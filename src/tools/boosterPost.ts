/**
 * boosterPost.ts — In-app messages (ANN-2193): a post of type "notification" with exactly one kind flag, plus a
 * settings row (saveNotification). The tools write the parts the dashboard's editor writes, in its order: the post
 * first, then the settings.
 *
 * The widget serves one message per kind: among live posts with that kind's flag (changelog posts with the same
 * booster too) it shows the newest start date that the visitor's targeting matches.
 */

import { z } from "zod";
import type { AnnouncekitClient } from "../client/announcekitClient.js";
import { ApiError, RateLimitError, ValidationError } from "../core/errors.js";
import { parseFilter, summarizeTargeting, widgetNames } from "./widgetTargeting.js";

/** The kinds the dashboard makes, by its names; the stored flag and settings type differ (boost-modal is the Pop-up). */
export const KINDS = {
  banner: { flag: "boost-bar", type: "bar", label: "Banner", titleMax: 120 },
  popup: { flag: "boost-modal", type: "modal", label: "Pop-up", titleMax: 40 },
} as const;
export type Kind = keyof typeof KINDS;
export const KIND_NAMES = ["banner", "popup"] as const;

/**
 * The Modal (boost-overlay): the dashboard no longer makes one and the widget does not show it. An older message can
 * carry it: it is listed and can be edited, paused or archived, but never taken live.
 */
const MODAL = { flag: "boost-overlay", type: "overlay", label: "Modal", titleMax: 120 } as const;
export type StoredKind = Kind | "modal";
const spec = (kind: StoredKind) => (kind === "modal" ? MODAL : KINDS[kind]);

export const MODAL_REFUSAL =
  "This is a Modal in-app message, and the widget does not show Modal messages, so it cannot go live. " +
  "Archive it with archive_post, or create a banner or pop-up with create_in_app_message.";

/** publish_post, schedule_post and update_in_app_message paused: false: a Modal is refused before anything is saved. */
export function refuseModal(flags: string[]): void {
  if (flags.includes(MODAL.flag)) throw new ValidationError(MODAL_REFUSAL);
}

const SHOW = { once: "seen_once", until_expired: "until_expire" } as const;
export type Show = keyof typeof SHOW;
export const SHOW_NAMES = ["once", "until_expired"] as const;
const BODY_MAX = 400;

/** The dashboard editor's defaults for a new message (defaultNotificationValues). */
const DEFAULT_OPTIONS: Record<string, unknown> = {
  "booster-modal-background-color": "FFFFFF",
  "booster-modal-color": "000000",
  "content-text-color": "858585",
  "shadow-color": "6374A5",
  "shadow-opacity": "",
  "booster-modal-position": "bottomright",
  "booster-modal-font-size": "1",
  "popup-modal-border-radius": "0",
  "booster-modal-shadow-color": "9b9b9b",
  "booster-modal-body": "667D9F",
  "booster-bar-background-color": "3778ff",
  "booster-bar-color": "ffffff",
  showdelay: 0,
  hidedelay: 0,
};

export const messageInputs = {
  name: z.string().optional().describe("Internal name, shown only in the dashboard's list. Defaults to the title."),
  link_url: z
    .string()
    .optional()
    .describe(
      "Banner only: where a click on the banner leads (a full https:// link); an action button set in the dashboard " +
        "takes its place. A pop-up has no link: its action button is set in the dashboard. \"\" removes it.",
    ),
  show: z
    .enum(SHOW_NAMES)
    .optional()
    .describe("once: each visitor sees it one time; until_expired: it shows until its end date. Default once."),
  starts_at: z
    .string()
    .optional()
    .describe(
      "Start (ISO datetime or YYYY-MM-DD, UTC). Kept only when it goes live with schedule_post at that time; " +
        "publish_post starts it now.",
    ),
  widget_ids: z
    .array(z.string())
    .optional()
    .describe("Show it only in these widgets (ids from list_widgets). Empty: every widget."),
  segment_filters: z
    .string()
    .optional()
    .describe('Advanced: the audience rule as JSON, \'{"filter":["equal","$widget","12"]}\'. Wins over widget_ids.'),
};

export const kindOf = (flags: string[]): StoredKind | null =>
  KIND_NAMES.find((k) => flags.includes(KINDS[k].flag)) ?? (flags.includes(MODAL.flag) ? "modal" : null);

/** The post's flags with exactly this kind's flag; flags that are not kinds stay as stored. */
export function withKind(stored: string[], kind: StoredKind): string[] {
  const kindFlags: string[] = [...KIND_NAMES.map((k) => KINDS[k].flag), MODAL.flag];
  return [...stored.filter((f) => !kindFlags.includes(f)), spec(kind).flag];
}

const textLength = (html: string) => html.replace(/<[^>]*>/g, "").replace(/&[#a-z0-9]+;/gi, "x").trim().length;

/**
 * The dashboard editor's limits: the title by kind, the text (without HTML) for a pop-up or modal. Only a banner
 * follows the settings link: an in-app pop-up ignores clicks outside its action button, a modal has no link.
 */
export function checkTexts(kind: StoredKind, title?: string, body?: string, link_url?: string): void {
  const { label, titleMax } = spec(kind);
  if (kind !== "banner" && link_url?.trim()) {
    throw new ValidationError(
      kind === "popup"
        ? "A Pop-up has no link: only its action button, set in the dashboard, opens one. Leave link_url out, or use a banner."
        : "A Modal has no link: a click on it opens nothing. Leave link_url out, or use a banner for a link.",
    );
  }
  if (title !== undefined && !title.trim()) throw new ValidationError("The title cannot be empty: it is the text people see.");
  if (title !== undefined && title.trim().length > titleMax) {
    throw new ValidationError(`A ${label} title can have up to ${titleMax} characters; this one has ${title.trim().length}.`);
  }
  if (body !== undefined && kind !== "banner" && textLength(body) > BODY_MAX) {
    throw new ValidationError(`A ${label}'s text can have up to ${BODY_MAX} characters (without HTML); this one has ${textLength(body)}.`);
  }
}

export interface Settings {
  type: string;
  interaction: string;
  url: string | null;
  options: Record<string, unknown>;
}

const isNotFound = (e: unknown) => e instanceof ApiError && /^not found\.?$/i.test(e.message.trim());

/** The stored settings row, or null when the message has none (made without the editor). */
export async function readSettings(client: AnnouncekitClient, project_id: string, post_id: string): Promise<Settings | null> {
  try {
    const data = await client.graphql<{ getNotification: Omit<Settings, "options"> & { options: unknown } }>(
      `query InAppSettings($project_id: ID!, $post_id: ID!) {
         getNotification(project_id: $project_id, post_id: $post_id) { type interaction url options }
       }`,
      { project_id, post_id },
    );
    const row = data.getNotification;
    // JSONObject comes back as a JSON string.
    const options = typeof row.options === "string" ? JSON.parse(row.options) : row.options;
    return { ...row, options: options && typeof options === "object" ? options : {} };
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

/** The settings as the tools answer them. */
export function settingsResult(kind: StoredKind | null, s: Settings | null) {
  if (!s) return null;
  const show = SHOW_NAMES.find((k) => SHOW[k] === s.interaction) ?? s.interaction;
  return { kind, show, ...(kind === "banner" ? { link_url: s.url || null } : {}) };
}

/**
 * Saves the whole settings row, as the editor does: the stored row (or the defaults) with the changes. options
 * goes as a JSON string and replaces the stored value whole, so it is always sent back complete.
 */
export async function saveSettings(
  client: AnnouncekitClient,
  project_id: string,
  post_id: string,
  kind: StoredKind,
  stored: Settings | null,
  change: { link_url?: string; show?: Show },
): Promise<Settings> {
  const type = spec(kind).type;
  const options = { ...(stored ? stored.options : DEFAULT_OPTIONS) };
  if (type === "bar" || type === "modal") {
    for (const key of ["showdelay", "hidedelay"]) if (options[key] === undefined || options[key] === null || options[key] === "") options[key] = 0;
  }
  const vars = {
    project_id,
    post_id,
    type,
    interaction: change.show ? SHOW[change.show] : stored?.interaction || SHOW.once,
    url: change.link_url !== undefined ? change.link_url.trim() : stored?.url || "",
    options: JSON.stringify(options),
  };
  await client.graphql(
    `mutation SaveInAppSettings($project_id: ID!, $post_id: ID!, $interaction: String!, $type: String, $options: JSONObject, $url: String) {
       saveNotification(project_id: $project_id, post_id: $post_id, interaction: $interaction, type: $type, options: $options, url: $url) { id }
     }`,
    vars,
  );
  return { type, interaction: vars.interaction, url: vars.url, options };
}

const unknownRead = (e: unknown) => {
  if (e instanceof ApiError && !(e instanceof RateLimitError)) return null;
  throw e;
};

type LiveRow = { id: string; type: string | null; visible_at: string; defaultContent: { title: string } | null };

/** The live post with this kind's flag that the widget serves now (newest start), other than `except`. */
export async function liveOfKind(
  client: AnnouncekitClient,
  project_id: string,
  kind: Kind,
  except: string,
): Promise<{ id: string; type: string; title: string; live_since: string } | null | undefined> {
  const filter = {
    v: 1,
    conds: [
      { p: "type", op: "is", v: ["post", "notification"] },
      { p: "status", op: "is", v: ["live"] },
      { p: "channel", op: "is", v: [KINDS[kind].flag] },
    ],
  };
  const list = await client
    .graphql<{ posts: { list: LiveRow[] } }>(
      `query LiveOfKind($project_id: ID!, $filter: JSONObject) {
         posts(project_id: $project_id, filter: $filter, order: "VISIBLE_AT") { list { id type visible_at defaultContent { title } } }
       }`,
      { project_id, filter: JSON.stringify(filter) },
    )
    .then((d) => d.posts.list, unknownRead);
  if (!list) return undefined;
  const newest = list
    .filter((p) => String(p.id) !== String(except))
    .sort((a, b) => new Date(b.visible_at).getTime() - new Date(a.visible_at).getTime())[0];
  if (!newest) return null;
  return {
    id: String(newest.id),
    type: newest.type === "notification" ? "in-app message" : "changelog post with this booster",
    title: newest.defaultContent?.title ?? "",
    live_since: newest.visible_at,
  };
}

/** Who sees the message once it is live, and what it takes the place of: for the tools' answers. */
export async function inAppOutlook(
  client: AnnouncekitClient,
  project_id: string,
  post_id: string,
  kind: Kind,
  segment_filters: unknown,
) {
  const raw = typeof segment_filters === "string" ? safeParse(segment_filters) : segment_filters;
  const targeted = parseFilter(raw) !== null && !(raw as { disabled?: boolean } | null)?.disabled;
  const [widgets, live] = await Promise.all([
    targeted ? widgetNames(client, project_id, [raw]) : [],
    liveOfKind(client, project_id, kind, post_id),
  ]);
  const replaces =
    live === undefined
      ? "unknown (the live messages could not be read)"
      : live === null
        ? null
        : { ...live, note: `Once this goes live it takes the place of "${live.title}" for the visitors both reach: one ${KINDS[kind].label} shows at a time, the newest.` };
  return {
    audience: targeted ? summarizeTargeting(raw, widgets).summary : "Every visitor of the widget, from the moment it goes live.",
    replaces,
  };
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
