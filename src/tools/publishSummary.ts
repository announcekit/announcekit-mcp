/**
 * publishSummary.ts — the publish options shared by the post tools, and the "what will happen" summary of a
 * publish (ANN-2177): when the post goes live, the channels it reaches, who gets the email, pin, expiry,
 * languages and plain-sentence warnings. Used by publish_post, schedule_post (dry_run and every real call)
 * and get_post (drafts).
 *
 * An email cannot be taken back, so a publish never sends one that the call did not ask for: when the stored
 * email switch is on and the call leaves email_subscribers out, the tools stop before saving.
 */

import { z } from "zod";
import type { AnnouncekitClient } from "../client/announcekitClient.js";
import { ApiError, RateLimitError, ValidationError } from "../core/errors.js";
import { parseFilter } from "./widgetTargeting.js";
import { editUrlOf, SAVE_POST_MUTATION, type SavePostResult } from "./postCommon.js";
import { inAppOutlook, kindOf, NPS_FLAG, readSurveySettings, refuseWithoutNps, surveyOutlook } from "./boosterPost.js";

/** The dashboard's booster names. The stored flags are named differently: boost-overlay is the Modal, boost-modal the Pop-up. */
const BOOSTERS = { bar: "boost-bar", modal: "boost-overlay", popup: "boost-modal" } as const;
type Booster = keyof typeof BOOSTERS;
const BOOSTER_NAMES = ["bar", "modal", "popup"] as const;
const BOOSTER_FLAGS: string[] = Object.values(BOOSTERS);
const BOOSTER_LABEL: Record<Booster, string> = { bar: "Bar", modal: "Modal", popup: "Pop-up" };

/** One sentence for the post tools' descriptions: which plan capabilities the options need. */
export const PLAN_NOTE =
  "Targeting needs the segmentation capability; pin, expiry and a later date need post_customization " +
  "(get_workspace plan.capabilities). ";

export const optionInputs = {
  pin: z.boolean().optional().describe("Pin the post to the top of the changelog (true) or unpin it (false). Omit to keep."),
  expire_at: z
    .string()
    .nullable()
    .optional()
    .describe("When the post stops showing (ISO datetime or YYYY-MM-DD, UTC). null removes the expiry; omit to keep."),
  boosters: z
    .array(z.enum(BOOSTER_NAMES))
    .optional()
    .describe(
      "Boosters, by their dashboard names: bar (Bar), modal (Modal), popup (Pop-up). Replaces the post's boosters; " +
        "an empty list removes them; omit to keep. Needs the In-app Notifications product.",
    ),
};

export const publishInputs = {
  email_subscribers: z
    .boolean()
    .optional()
    .describe(
      "Email the post to subscribers (true) or not (false). An email cannot be taken back: run dry_run first, tell " +
        "the person how many subscribers it reaches, and pass true only after they agree. Required when the post's " +
        "email switch is already on.",
    ),
  ...optionInputs,
  dry_run: z
    .boolean()
    .optional()
    .describe("true: save nothing, only answer what this call would do (the summary)."),
};

/** A saved post for the answer: boosters by name, not the raw flags. */
export function postResult({ flags, ...post }: SavePostResult["savePost"]) {
  return { ...post, edit_url: editUrlOf(post), boosters: boostersOf(flags) };
}

export function boostersOf(flags: string[]): Booster[] {
  return BOOSTER_NAMES.filter((b) => flags.includes(BOOSTERS[b]));
}

/** The post's flags with its boosters replaced; other flags stay as stored. */
export function withBoosters(stored: string[], boosters: readonly Booster[]): string[] {
  return [...stored.filter((f) => !BOOSTER_FLAGS.includes(f)), ...boosters.map((b) => BOOSTERS[b])];
}

export function checkDate(value: string | null | undefined, name: string): void {
  if (typeof value === "string" && isNaN(new Date(value).getTime())) throw new ValidationError(`Invalid ${name} date.`);
}

interface PostFields {
  id: string;
  type: string | null;
  is_draft: boolean;
  is_paused: boolean | null;
  is_pushed: boolean;
  is_pinned: boolean;
  visible_at: string;
  expire_at: string | null;
  flags: string[];
  segment_filters: unknown;
  contents: Array<{ locale_id: string }>;
}

export interface PublishContext {
  post: PostFields;
  /** The workspace's products (plan and live add-ons). */
  products: string[];
  project: {
    is_subscribable: boolean;
    locales: Array<{ locale_id: string }>;
    plan: { hasSubscriptions: boolean; hasBoosters: boolean };
    email_quota: { remaining: number } | null;
    feeds: Array<{ is_disabled: boolean }>;
  };
  /** null: this connection may not read Workspace setup, or the API did not answer. */
  widgets: Array<{ version: number }> | null;
  changelogOn: boolean | null;
  audience: { total: number | null; in_segment: number | null } | null;
}

/** An in-app message or an NPS survey: the widget shows it on its own, and going live lifts its pause. */
const isBooster = (p: { type: string | null }) => p.type === "notification" || p.type === "nps";
const isLive = (p: PostFields) => !p.is_draft && new Date(p.visible_at).getTime() <= Date.now();
/** The email went out with an earlier publish (the app never sends it twice). */
const emailAlreadySent = (p: PostFields) => p.is_pushed && isLive(p);
const canEmail = (c: PublishContext) => c.project.is_subscribable && c.project.plan.hasSubscriptions && (c.post.type ?? "post") === "post";
const segmented = (p: PostFields) => {
  const raw = typeof p.segment_filters === "string" ? safeParse(p.segment_filters) : p.segment_filters;
  return parseFilter(raw) !== null && !(raw as { disabled?: boolean } | null)?.disabled;
};
const safeParse = (s: string) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

/** A read the summary can do without: refused or missing (an older API) reads as "unknown". */
const orUnknown = (e: unknown) => {
  if (e instanceof ApiError && !(e instanceof RateLimitError)) return null;
  throw e;
};

/** Reads what the summary needs. The subscriber count runs only when an email may go out (it can take seconds). */
export async function readPublishContext(
  client: AnnouncekitClient,
  project_id: string,
  post_id: string,
  email_subscribers?: boolean,
): Promise<PublishContext> {
  const data = await client.graphql<{
    post: PostFields;
    project: PublishContext["project"];
    apiAccess: { has_permissions: boolean; areas: Array<{ key: string; level: string }>; products: string[] };
  }>(
    `query PublishContext($project_id: ID!, $post_id: ID!) {
       post(project_id: $project_id, post_id: $post_id) {
         id type is_draft is_paused is_pushed is_pinned visible_at expire_at flags segment_filters contents { locale_id }
       }
       project(project_id: $project_id) {
         is_subscribable locales { locale_id } plan { hasSubscriptions hasBoosters }
         email_quota { remaining } feeds { is_disabled }
       }
       apiAccess(project_id: $project_id) { has_permissions areas { key level } products }
     }`,
    { project_id, post_id },
  );
  const setup = data.apiAccess.areas.find((a) => a.key === "setup");
  const canReadSetup = !data.apiAccess.has_permissions || setup?.level === "read" || setup?.level === "write";
  const c: PublishContext = {
    post: data.post,
    project: data.project,
    products: data.apiAccess.products,
    widgets: null,
    changelogOn: null,
    audience: null,
  };
  const wantsEmail = (email_subscribers ?? c.post.is_pushed) && canEmail(c) && !emailAlreadySent(c.post);

  const [widgets, audience] = await Promise.all([
    canReadSetup
      ? client
          .graphql<{ widgets: Array<{ version: number }> }>(
            `query PublishWidgets($project_id: ID!) { widgets(project_id: $project_id) { id version } }`,
            { project_id },
          )
          .then((d) => d.widgets, orUnknown)
      : null,
    wantsEmail
      ? client
          .graphql<{ postEmailAudience: { total: number | null; in_segment: number | null } }>(
            `query PostEmailAudience($project_id: ID!, $post_id: ID!) {
               postEmailAudience(project_id: $project_id, post_id: $post_id) { total in_segment }
             }`,
            { project_id, post_id },
          )
          .then((d) => d.postEmailAudience, orUnknown)
      : null,
  ]);
  c.widgets = widgets;
  // Without Workspace setup the API answers an empty list, not an error.
  c.changelogOn = canReadSetup ? c.project.feeds.some((f) => !f.is_disabled) : null;
  c.audience = audience;
  return c;
}

const utc = (iso: string) => `${new Date(iso).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const count = (n: number | null | undefined) => (typeof n === "number" ? n : "unknown");

/** The sentence publish_post / schedule_post answer when the stored email switch is on and the call did not say. */
export function emailConfirmation(c: PublishContext): string | null {
  if (!c.post.is_pushed || !canEmail(c) || emailAlreadySent(c.post)) return null;
  const n = c.audience?.in_segment;
  return (
    `This post is set to email ${typeof n === "number" ? n : "an unknown number of"} subscribers. ` +
    "Pass email_subscribers: true to send it, or false to publish without the email."
  );
}

export interface SummaryInput {
  /** "now", an ISO time, or null when the post is already live and keeps its date. */
  goes_live: string | null;
  email: boolean;
  pin: boolean;
  expire_at: string | null;
  boosters: Booster[];
  /** The save kept the post a draft. */
  kept_as_draft?: boolean;
  /** The stored email switch is on and the call did not say (dry_run only; a real call stops). */
  email_unconfirmed?: boolean;
}

export function buildSummary(c: PublishContext, s: SummaryInput) {
  const p = c.post;
  const warnings: string[] = [];
  const sent = emailAlreadySent(p);
  const sends = s.email && canEmail(c) && !sent && !s.kept_as_draft;
  const reach = c.audience?.in_segment;
  const total = c.audience?.total;

  let email: Record<string, unknown> = { on: false };
  if (sent) email = { on: false, note: "Already sent on an earlier publish; it is not sent again." };
  else if (sends) {
    email = { on: true, reaches: count(reach), subscribers_total: count(total) };
    // Without People data access the app gives the total only for a targeted post.
    if (typeof reach !== "number")
      warnings.push(
        typeof total === "number" && segmented(p)
          ? "How many of the subscribers the post's targeting keeps is unknown: the count did not finish in time, or this connection has no People data access."
          : "The subscriber count did not finish in time; how many get the email is unknown."
      );
    if (segmented(p)) warnings.push("The post's targeting also narrows who gets the email.");
    const left = c.project.email_quota?.remaining;
    if (typeof left === "number") {
      email.allowance_left = left;
      if (typeof reach === "number" && reach > left) {
        email.held_back = reach - left;
        warnings.push(`${reach - left} subscribers are over this workspace's email allowance (${left} left) and will not get the email.`);
      }
    }
  } else if (s.email && !canEmail(c) && !s.kept_as_draft) {
    warnings.push("Email was asked for, but this workspace cannot email subscribers (its plan, or subscriptions are off): the email is not sent.");
  }
  if (s.email_unconfirmed) warnings.push(emailConfirmation(c) ?? "");

  const unknownSetup = "unknown (this connection cannot read Workspace setup)";
  const widget = c.widgets === null ? unknownSetup : c.widgets.length ? "yes" : "no widget in this workspace";
  if (s.boosters.length) {
    const added = s.boosters.filter((b) => !boostersOf(p.flags).includes(b));
    if (!c.project.plan.hasBoosters && added.length) {
      warnings.push("Boosters need the In-app Notifications product, which this workspace does not have: saving them is refused.");
    } else if (c.widgets && !c.widgets.some((w) => w.version >= 2)) {
      warnings.push("Boosters show only in a version 2 widget, and this workspace has none: they are not shown.");
    }
    // Changelog posts only: the widget keeps an in-app Modal message whatever the newest post is.
    if (s.boosters.includes("modal") && (p.type ?? "post") === "post")
      warnings.push("The Modal booster shows only while this post is the newest in the widget.");
  }
  if (c.widgets?.length === 0 && c.changelogOn === false && !sends && !s.boosters.length) {
    warnings.push("The post reaches nobody: no widget, the changelog page is off, no email and no booster.");
  }
  if (p.is_paused) warnings.push("The post is paused: it is not shown until it is resumed in the dashboard.");
  if (s.kept_as_draft) warnings.push("The post was kept as a draft; it is not published.");

  const have = p.contents.map((x) => x.locale_id);
  const missing = c.project.locales.map((l) => l.locale_id).filter((l) => !have.includes(l));
  return {
    goes_live: s.kept_as_draft
      ? "not published"
      : s.goes_live === null
        ? `already live since ${utc(p.visible_at)}`
        : s.goes_live === "now"
          ? "now"
          : utc(s.goes_live),
    channels: {
      widget,
      changelog_page:
        p.type === "notification"
          ? "not shown there (an in-app message)"
          : p.type === "nps"
            ? "not shown there (an NPS survey)"
            : c.changelogOn === null
              ? unknownSetup
              : c.changelogOn
                ? "on"
                : "off",
      email: sends ? "on" : "off",
      boosters: s.boosters.map((b) => BOOSTER_LABEL[b]),
    },
    email,
    pinned: s.pin,
    expires_at: s.expire_at ? utc(s.expire_at) : "never",
    languages: { with_content: have, ...(missing.length ? { missing } : {}) },
    warnings: warnings.filter(Boolean),
  };
}

export interface PublishArgs {
  project_id: string;
  post_id: string;
  email_subscribers?: boolean;
  pin?: boolean;
  expire_at?: string | null;
  boosters?: Booster[];
  dry_run?: boolean;
}

/**
 * publish_post (when = "now") and schedule_post (when = an ISO time in the future). Partial save: only the
 * publish state and the options passed change. publish_post on a live post keeps its date.
 */
export async function runPublish(client: AnnouncekitClient, args: PublishArgs, when: string) {
  checkDate(args.expire_at, "expire_at");
  const read = await readPublishContext(client, args.project_id, args.post_id, args.email_subscribers);
  const p = read.post;
  if (p.type === "nps") refuseWithoutNps(read.products);
  if (args.boosters !== undefined && (p.type ?? "post") !== "post") {
    throw new ValidationError(
      p.type === "nps"
        ? "boosters apply to changelog posts only: an NPS survey has none."
        : "boosters apply to changelog posts only: an in-app message's kind is fixed when it is created.",
    );
  }
  const keepsDate = when === "now" && isLive(p);
  // Going live lifts an in-app message's or survey's pause, as the editor's Resume does; the summary reads it unpaused.
  const unpause = isBooster(p) && (!!p.is_paused || !keepsDate);
  const c = unpause ? { ...read, post: { ...p, is_paused: false } } : read;
  const inApp = isBooster(p) && !keepsDate ? await inAppBlock(client, args.project_id, p) : undefined;
  const key = when === "now" ? "published" : "scheduled";
  const plan: SummaryInput = {
    goes_live: keepsDate ? null : when,
    email: args.email_subscribers ?? p.is_pushed,
    pin: args.pin ?? p.is_pinned,
    expire_at: args.expire_at !== undefined ? args.expire_at : p.expire_at,
    boosters: args.boosters ?? boostersOf(p.flags),
  };
  const confirm = args.email_subscribers === undefined ? emailConfirmation(c) : null;
  if (args.dry_run) return { dry_run: true, saved: false, summary: buildSummary(c, { ...plan, email_unconfirmed: !!confirm }), ...inApp };
  // Nothing is saved: the person has to say whether the email goes out.
  if (confirm) return { [key]: false, saved: false, message: confirm, summary: buildSummary(c, plan) };

  const vars: Record<string, unknown> = { project_id: args.project_id, post_id: args.post_id, partial: true };
  if (!keepsDate) {
    vars.is_draft = false;
    vars.visible_at = when === "now" ? new Date().toISOString() : when;
  }
  // Never false on a post that was already emailed: it is sent, and the app would read it as an edit.
  if (args.email_subscribers !== undefined && !emailAlreadySent(p)) vars.is_pushed = args.email_subscribers;
  if (args.pin !== undefined) vars.is_pinned = args.pin;
  if (args.expire_at !== undefined) vars.expire_at = args.expire_at;
  if (args.boosters !== undefined) vars.flags = withBoosters(p.flags, args.boosters);
  if (unpause) vars.is_paused = false;

  if (keepsDate && Object.keys(vars).length === 3) {
    return { published: true, already_published: true, message: "The post is already published; nothing was changed.", summary: buildSummary(c, plan), ...inApp };
  }
  const saved = (await client.graphql<SavePostResult>(SAVE_POST_MUTATION, vars)).savePost;
  const kept = saved.is_draft;
  return {
    // What happened, not what was asked: a save can keep the post a draft.
    [key]: !kept && !saved.is_paused,
    ...(kept
      ? { message: "The post was kept as a draft; it is not published." }
      : keepsDate
        ? { already_published: true, message: "The post was already published: its date is unchanged, only the options passed were applied." }
        : {}),
    ...(key === "scheduled" && !kept ? { goes_live_at: when } : {}),
    post: postResult(saved),
    summary: buildSummary({ ...c, post: { ...c.post, is_paused: saved.is_paused } }, {
      ...plan,
      pin: saved.is_pinned,
      expire_at: saved.expire_at,
      boosters: boostersOf(saved.flags),
      kept_as_draft: kept,
    }),
    ...inApp,
  };
}

/** An in-app message or survey: who sees it and what it takes the place of, read before the save (after it, it is the live one). */
async function inAppBlock(client: AnnouncekitClient, project_id: string, p: PostFields) {
  if (p.type === "nps") {
    return {
      survey: p.flags.includes(NPS_FLAG)
        ? await surveyOutlook(
            client,
            project_id,
            p.id,
            p.segment_filters,
            !!(await readSurveySettings(client, project_id, p.id))?.identified_only,
          )
        : { warning: "This survey has no boost-nps flag, so the widget does not show it: it was made without the NPS editor. Create a new one with create_nps_survey." },
    };
  }
  const kind = kindOf(p.flags);
  if (!kind) {
    return { in_app: { kind: null, warning: "This in-app message has no kind (banner, pop-up or modal): the widget does not show it." } };
  }
  return { in_app: { kind, ...(await inAppOutlook(client, project_id, p.id, kind, p.segment_filters)) } };
}

/** get_post: what publishing a draft with its stored options would do. */
export async function draftSummary(client: AnnouncekitClient, project_id: string, post_id: string) {
  const read = await readPublishContext(client, project_id, post_id);
  // publish_post lifts an in-app message's or survey's pause.
  const c = isBooster(read.post) ? { ...read, post: { ...read.post, is_paused: false } } : read;
  const p = c.post;
  return buildSummary(c, {
    goes_live: "now",
    email: p.is_pushed,
    pin: p.is_pinned,
    expire_at: p.expire_at,
    boosters: boostersOf(p.flags),
    email_unconfirmed: true,
  });
}
