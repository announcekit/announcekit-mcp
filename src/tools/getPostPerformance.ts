/**
 * get_post_performance — One post in depth: all-time channel numbers (as the
 * Posts page's row), email detail, and views by source and reactions by kind
 * for a range (as the post page's breakdown). Reads the app's own queries.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import { ANALYTICS_UNAVAILABLE, analyticsRange, dayInput, isAnalyticsFailure } from "./listCommon.js";

interface PostAnalytics {
  views: number | null;
  link_clicks: number | null;
  booster_shows: number | null;
  booster_clicks: number | null;
  inapp_shows: number | null;
  inapp_clicks: number | null;
  inapp_dismissals: number | null;
  email_sent: number | null;
  email_opened: number | null;
  email_clicked: number | null;
}

interface EmailStats {
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  pending: number;
  sent_at: string | null;
}

/** The value, or null when the request failed in the analytics service; any other failure fails the call. */
function value<T>(settled: PromiseSettledResult<T>): T | null {
  if (settled.status === "fulfilled") return settled.value;
  if (isAnalyticsFailure(settled.reason)) return null;
  throw settled.reason;
}

export default defineTool({
  name: "get_post_performance",
  title: "Post Performance",
  description:
    "Returns one post's performance. all_time: views, link clicks, booster shows and clicks, in-app shows, clicks " +
    "and dismissals, email sent, opened and clicked (as the Posts page's row). email: delivered, pending and when " +
    "the first email went out. In the range: views and distinct people by source (each widget, the portal) and " +
    "reactions by kind. A null number is not known, never 0; `notes` says why (never emailed, the channel does " +
    "not apply to this post type, analytics did not answer). The range defaults to the last 90 days and goes back " +
    "at most 13 months.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    post_id: z.string().describe("The post ID"),
    since: dayInput("Start of the range for sources and reactions (optional, default 90 days ago)."),
    until: dayInput("End of the range, inclusive (optional, default today)."),
  },
  handler: async ({ project_id, post_id, since, until }, { client }) => {
    const id = post_id.trim();
    if (!/^\d+$/.test(id)) throw new ValidationError(`post_id must be a post's numeric id, got "${post_id}".`);
    const range = analyticsRange(since, until, 90);
    const input = { project_id, ...range, post_id: [Number(id)] };

    const [stats, email, sources, reactions] = await Promise.allSettled([
      client.graphql<{ postAnalytics: PostAnalytics[] }>(
        `query PostAnalytics($project_id: ID!, $post_ids: [ID!]!) {
           postAnalytics(project_id: $project_id, post_ids: $post_ids) {
             views link_clicks booster_shows booster_clicks inapp_shows inapp_clicks inapp_dismissals
             email_sent email_opened email_clicked
           }
         }`,
        { project_id, post_ids: [id] }
      ),
      client.graphql<{ postEmailStats: EmailStats }>(
        `query PostEmailStats($project_id: ID!, $post_id: ID!) {
           postEmailStats(project_id: $project_id, post_id: $post_id) { sent delivered opened clicked pending sent_at }
         }`,
        { project_id, post_id: id }
      ),
      client.graphql<{ postViewsBySource: unknown[] }>(
        `query Sources($input: AnalyticsInput!) { postViewsBySource(input: $input) { surface surface_id views people } }`,
        { input }
      ),
      client.graphql<{ analyticsReactions: unknown[] }>(
        `query Reactions($input: AnalyticsInput!) { analyticsReactions(input: $input) { reaction count } }`,
        { input }
      ),
    ]);

    // postEmailStats answers "not found" for a post of another project or a deleted one.
    const mail = value(email)?.postEmailStats ?? null;
    // One post asked, so at most one row.
    const row = value(stats)?.postAnalytics[0] ?? null;
    const bySource = value(sources)?.postViewsBySource ?? null;
    const byReaction = value(reactions)?.analyticsReactions ?? null;

    const notes: string[] = [];
    const unavailable: string[] = [];
    // Nothing went out yet: postEmailStats and postAnalytics answer 0s then, which are not known, so null.
    const neverEmailed = mail ? mail.sent_at === null : row?.email_sent === null;
    const sentOnly = (n: number | null) => (neverEmailed ? null : n);
    const all = row && {
      ...row,
      email_sent: sentOnly(row.email_sent),
      email_opened: sentOnly(row.email_opened),
      email_clicked: sentOnly(row.email_clicked),
    };
    const emailDetail = mail && {
      sent: sentOnly(mail.sent),
      delivered: sentOnly(mail.delivered),
      opened: sentOnly(mail.opened),
      clicked: sentOnly(mail.clicked),
      pending: mail.pending,
      first_sent_at: mail.sent_at,
    };

    if (!all || all.views === null) {
      unavailable.push("all_time");
    } else {
      if (all.booster_shows === null) notes.push("Booster numbers are null: boosters do not apply to an in-app notification.");
      if (all.inapp_shows === null) notes.push("In-app numbers are null: they apply to in-app notifications only.");
      else if (all.inapp_clicks === null) notes.push("inapp_clicks is null: this notification has no action button.");
    }
    if (neverEmailed) notes.push("Email numbers are null: this post was never emailed (pending counts recipients still waiting).");
    if (!bySource) unavailable.push("sources");
    if (!byReaction) unavailable.push("reactions");
    if (unavailable.length) {
      const named = unavailable.map((u) => (u === "all_time" ? "all_time views, link clicks, booster and in-app numbers" : u));
      notes.push(`Not answered by the analytics service: ${named.join(", ")}. ${ANALYTICS_UNAVAILABLE}`);
    }

    return {
      post_id: id,
      all_time: all,
      email: emailDetail,
      range,
      sources: bySource,
      reactions: byReaction,
      ...(unavailable.length ? { unavailable } : {}),
      ...(notes.length ? { notes } : {}),
    };
  },
});
