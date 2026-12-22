/**
 * boosterPost.ts — In-app messages and NPS surveys (ANN-2193). An in-app message is a post of type "notification"
 * with exactly one kind flag plus a settings row (saveNotification); a survey is a post of type "nps" with the flag
 * boost-nps plus a settings row (saveNps). The tools write the parts the dashboard's editors write, in their order:
 * the post first, then the settings.
 *
 * The widget serves one message per kind and one survey: among live posts with that flag (for a kind, changelog
 * posts with the same booster too) it shows the newest start date that the visitor's targeting matches.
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

/** Start and targeting, shared by the in-app message and survey tools. */
export const scheduleInputs = {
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
  ...scheduleInputs,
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

/** A JSONObject comes back as a JSON string. */
function optionsOf(raw: unknown): Record<string, unknown> {
  const options = typeof raw === "string" ? JSON.parse(raw) : raw;
  return options && typeof options === "object" ? (options as Record<string, unknown>) : {};
}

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
    return { ...row, options: optionsOf(row.options) };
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

type Live = { id: string; title: string; live_since: string };

/** Who sees it once it is live, and what it takes the place of: for the tools' answers. */
async function outlook(
  client: AnnouncekitClient,
  project_id: string,
  segment_filters: unknown,
  live: () => Promise<Live | null | undefined>,
  label: string,
  plural: string,
  identifiedOnly = false,
) {
  const raw = typeof segment_filters === "string" ? safeParse(segment_filters) : segment_filters;
  const targeted = parseFilter(raw) !== null && !(raw as { disabled?: boolean } | null)?.disabled;
  const [widgets, current] = await Promise.all([targeted ? widgetNames(client, project_id, [raw]) : [], live()]);
  const replaces =
    current === undefined
      ? `unknown (the live ${plural} could not be read)`
      : current === null
        ? null
        : { ...current, note: `Once this goes live it takes the place of "${current.title}" for the visitors both reach: one ${label} shows at a time, the newest.` };
  const noId = `Visitors without a user ID see no ${label} while this is the newest live one.`;
  const audience = targeted
    ? `${summarizeTargeting(raw, widgets).summary}${identifiedOnly ? ` Only identified users among them see it. ${noId}` : ""}`
    : identifiedOnly
      ? `Only identified users (people the app names to the widget with a user ID), from the moment it goes live. ${noId}`
      : "Every visitor of the widget, from the moment it goes live.";
  return { audience, replaces };
}

export const inAppOutlook = (client: AnnouncekitClient, project_id: string, post_id: string, kind: Kind, segment_filters: unknown) =>
  outlook(client, project_id, segment_filters, () => liveOfKind(client, project_id, kind, post_id), KINDS[kind].label, "messages");

export const surveyOutlook = (
  client: AnnouncekitClient,
  project_id: string,
  post_id: string,
  segment_filters: unknown,
  identifiedOnly = false,
) => outlook(client, project_id, segment_filters, () => liveSurvey(client, project_id, post_id), "NPS survey", "surveys", identifiedOnly);

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

/* ---- NPS surveys: post type "nps", flag boost-nps, settings row saveNps (the NPS editor's save). ---- */

export const NPS_FLAG = "boost-nps";

export const NO_NPS_REFUSAL =
  "This workspace does not have NPS surveys (on its plan or as an add-on), so its surveys stay paused and cannot go live.";

/**
 * publish_post, schedule_post and update_nps_survey paused: false. When a workspace loses NPS the app only pauses its
 * surveys, and a partial save does not check the plan, so the product is checked here before anything is saved.
 */
export function refuseWithoutNps(products: string[]): void {
  if (!products.includes("nps")) throw new ValidationError(NO_NPS_REFUSAL);
}

const SURVEY_SHOW = { until_answered: "submit_response", until_closed: "until_close", once: "only_once" } as const;
export type SurveyShow = keyof typeof SURVEY_SHOW;
export const SURVEY_SHOW_NAMES = ["until_answered", "until_closed", "once"] as const;
export const DEFAULT_QUESTION = "How likely are you to recommend our product to a friend or colleague?";
const DEFAULT_FOLLOW_UP = "What's the reason for your score?";
const QUESTION_MAX = 150;
const NAME_MAX = 50;

/** The NPS editor's defaults for a new survey (defaultNpsValues). */
const NPS_OPTIONS: Record<string, unknown> = {
  "booster-nps-background-color": "FFFFFF",
  "booster-nps-title-color": "000000",
  "booster-nps-body-color": "667D9F",
  "booster-nps-button-text-color": "3778FF",
  "booster-nps-button-border-color": "3778FF",
  "booster-nps-shadow-color": "6374A5",
  "booster-nps-position": "bottomcenter",
  "booster-nps-shadow-size": "0",
};

export const surveyInputs = {
  name: z.string().optional().describe("Internal name, shown only in the dashboard's list, up to 50 characters. Defaults to the question."),
  ask_reason: z.boolean().optional().describe("Ask the follow-up question after the score (true, the default) or not (false)."),
  follow_up_question: z
    .string()
    .optional()
    .describe(`The follow-up question, up to 150 characters. Default "${DEFAULT_FOLLOW_UP}"`),
  show: z
    .enum(SURVEY_SHOW_NAMES)
    .optional()
    .describe(
      "until_answered: it keeps showing until the person gives a score (the default); until_closed: closing it counts " +
        "as done; once: each person sees it one time, answered or not.",
    ),
  identified_only: z
    .boolean()
    .optional()
    .describe(
      "Only identified users can answer: true shows the survey only to people the app names to the widget with a " +
        "user ID (usually signed-in users); everyone else sees no survey, and if the app sends no user IDs nobody " +
        "sees it. Default false. Omit on update to keep the stored value.",
    ),
  ...scheduleInputs,
};

/** The NPS editor's limits. */
export function checkSurveyTexts(question?: string, follow_up_question?: string, name?: string): void {
  if (question !== undefined && !question.trim()) throw new ValidationError("The question cannot be empty: it is what people score.");
  const long: Array<[string | undefined, number, string]> = [
    [question, QUESTION_MAX, "The question"],
    [follow_up_question, QUESTION_MAX, "The follow-up question"],
    [name, NAME_MAX, "The name"],
  ];
  for (const [text, max, what] of long) {
    const n = text?.trim().length ?? 0;
    if (n > max) throw new ValidationError(`${what} can have up to ${max} characters; this one has ${n}.`);
  }
}

/** The internal name: as given, or the question, cut at a word to the dashboard's 50 characters. */
export function surveyName(name: string | null | undefined, question: string): string {
  if (name?.trim()) return name.trim();
  return question.length <= NAME_MAX ? question : `${question.slice(0, NAME_MAX - 1).replace(/\s+\S*$/, "")}…`;
}

export interface SurveySettings {
  interaction: string;
  follow_up_question: string;
  skip_reason: boolean;
  identified_only: boolean;
  options: Record<string, unknown>;
}

/** The stored survey settings, or null when the survey has none (made without the editor). */
export async function readSurveySettings(client: AnnouncekitClient, project_id: string, post_id: string): Promise<SurveySettings | null> {
  try {
    const data = await client.graphql<{ getNps: Omit<SurveySettings, "options"> & { options: unknown } }>(
      `query SurveySettings($project_id: ID!, $post_id: ID!) {
         getNps(project_id: $project_id, post_id: $post_id) { interaction follow_up_question skip_reason identified_only options }
       }`,
      { project_id, post_id },
    );
    const s = data.getNps;
    return { ...s, skip_reason: !!s.skip_reason, identified_only: !!s.identified_only, options: optionsOf(s.options) };
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

/** The survey settings as the tools answer them. */
export function surveySettingsResult(question: string | null, s: SurveySettings | null) {
  if (!s) return null;
  const show = SURVEY_SHOW_NAMES.find((k) => SURVEY_SHOW[k] === s.interaction) ?? s.interaction;
  return { show, question, ask_reason: !s.skip_reason, follow_up_question: s.follow_up_question, identified_only: s.identified_only };
}

/**
 * Saves the whole survey settings row, as the NPS editor does: the stored row (or the defaults) with the changes.
 * options goes back unchanged as a JSON string; an empty follow-up question becomes the default (the app refuses "").
 */
export async function saveSurveySettings(
  client: AnnouncekitClient,
  project_id: string,
  post_id: string,
  stored: SurveySettings | null,
  change: { show?: SurveyShow; ask_reason?: boolean; follow_up_question?: string; identified_only?: boolean },
): Promise<SurveySettings> {
  const options = { ...(stored ? stored.options : NPS_OPTIONS) };
  const row = {
    interaction: change.show ? SURVEY_SHOW[change.show] : stored?.interaction || SURVEY_SHOW.until_answered,
    skip_reason: change.ask_reason !== undefined ? !change.ask_reason : !!stored?.skip_reason,
    follow_up_question: (change.follow_up_question ?? stored?.follow_up_question ?? "").trim() || DEFAULT_FOLLOW_UP,
    identified_only: change.identified_only ?? !!stored?.identified_only,
  };
  await client.graphql(
    `mutation SaveSurveySettings($project_id: ID!, $post_id: ID!, $interaction: String!, $follow_up_question: String, $options: JSONObject, $skip_reason: Boolean, $identified_only: Boolean) {
       saveNps(project_id: $project_id, post_id: $post_id, interaction: $interaction, follow_up_question: $follow_up_question, options: $options, skip_reason: $skip_reason, identified_only: $identified_only) { id }
     }`,
    { project_id, post_id, ...row, options: JSON.stringify(options) },
  );
  return { ...row, options };
}

type SurveyRow = { id: string; status: string | null; visible_at: string; defaultContent: { title: string } | null };

/** The live survey the widget serves now (newest start), other than `except`. Only surveys carry boost-nps. */
export async function liveSurvey(client: AnnouncekitClient, project_id: string, except: string): Promise<Live | null | undefined> {
  // The posts view filter has no survey type: the survey list (any status, newest start first) is read instead.
  const list = await client
    .graphql<{ posts: { list: SurveyRow[] } }>(
      `query LiveSurvey($project_id: ID!) {
         posts(project_id: $project_id, postStatus: "Nps", orderField: "visible_at") { list { id status visible_at defaultContent { title } } }
       }`,
      { project_id },
    )
    .then((d) => d.posts.list, unknownRead);
  if (!list) return undefined;
  const newest = list
    .filter((p) => String(p.id) !== String(except) && String(p.status).toLowerCase() === "live")
    .sort((a, b) => new Date(b.visible_at).getTime() - new Date(a.visible_at).getTime())[0];
  if (!newest) return null;
  return { id: String(newest.id), title: newest.defaultContent?.title ?? "", live_since: newest.visible_at };
}
