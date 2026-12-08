/**
 * get_overview — The dashboard's Overview page for 7, 30 or 90 days: one block
 * per product the workspace has, plus top and least read posts, post views by
 * source and readers. Reads the app's own cached Overview queries; nothing is
 * computed here.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { AuthError, RateLimitError, ValidationError } from "../core/errors.js";
import { postStatsReport } from "./getPostStats.js";

const DAYS = [7, 30, 90];

// overviewBlocks' block names -> the result's keys.
const BLOCK_KEYS: Record<string, string> = {
  reach: "reach",
  posts: "posts",
  knowledgeBase: "knowledge_base",
  roadmap: "roadmap",
  featureRequests: "feature_requests",
  nps: "nps",
  inApp: "in_app",
  tours: "tours",
  email: "email",
};

const DAY_VALUES = "daily { day views }";
const BLOCKS_QUERY = `query Overview($project_id: ID!, $days: Int!) {
  overviewBlocks(project_id: $project_id, days: $days,
                 blocks: [REACH, POSTS, KNOWLEDGE_BASE, ROADMAP, FEATURE_REQUESTS, NPS, IN_APP, TOURS, EMAIL]) {
    range { start end prev_start }
    unavailable
    reach {
      widget { ever_seen loads opens prev_loads prev_opens widgets live_installs
               by_widget { widget_id name loads opens } daily { day loads opens } }
      portal { enabled url views prev_views index_views post_views subs prev_subs unsubs ${DAY_VALUES} }
      people { total new_in_range active_in_range window_days }
    }
    posts { published prev_published live next_scheduled { id title visible_at } views
            reactions { reaction count } comments prev_comments ${DAY_VALUES} }
    knowledgeBase { views prev_views helpful_yes helpful_no searches no_result_searches published_articles ${DAY_VALUES} }
    roadmap { by_status { status_id name count } linked_to_requests }
    featureRequests { total created prev_created votes prev_votes comments prev_comments pending_approval untriaged }
    nps { score prev_score responses prev_responses promoters passives detractors active_surveys }
    inApp { live shows clicks }
    tours { live_tours live_checklists started completed goal_reached broken }
    email { quota_limit quota_used quota_window quota_resets_at is_enabled reachable subscribed unsubscribed bounces
            sent opened clicked }
  }
  overviewAudience(project_id: $project_id, days: $days) {
    tracked_users prev_tracked_users sessions prev_sessions devices { desktop mobile } countries { code count }
  }
}`;

type Block = Record<string, unknown> | null;
type Day = Record<string, string | number>;

interface OverviewResult {
  overviewBlocks: { range: { start: string; end: string; prev_start: string }; unavailable: string[] } & Record<string, Block>;
  overviewAudience: Record<string, unknown> | null;
}

/** Every day from start to end (YYYY-MM-DD, inclusive). */
function rangeDays(start: string, end: string): string[] {
  const days: string[] = [];
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += 86_400_000) {
    days.push(new Date(t).toISOString().slice(0, 10));
  }
  return days;
}

/**
 * The block without its per-day rows, or, when asked, with one compact row per
 * day of the range: the app leaves days without events out, so they are 0. A
 * series whose total is null (analytics did not answer) has no daily rows.
 */
function withDaily(block: Record<string, unknown>, days: string[] | null, fields: string[], total: string) {
  const { daily, ...rest } = block as { daily?: Day[] } & Record<string, unknown>;
  if (!days || !daily || rest[total] === null) return rest;
  const byDay = new Map(daily.map((d) => [d.day, d]));
  return { ...rest, daily: { columns: ["day", ...fields], rows: days.map((day) => [day, ...fields.map((f) => byDay.get(day)?.[f] ?? 0)]) } };
}

/** A failed side request leaves its part out (named in unavailable); auth and rate limits fail the call. */
async function settle<T>(work: Promise<T>): Promise<T | undefined> {
  try {
    return await work;
  } catch (err) {
    if (err instanceof AuthError || err instanceof RateLimitError) throw err;
    return undefined;
  }
}

export default defineTool({
  name: "get_overview",
  title: "Workspace Overview",
  description:
    "Returns what the dashboard's Overview page shows for the last 7, 30 or 90 days: one block per product the " +
    "workspace has (reach: widget loads/opens per widget, portal views, subscribers, people; posts: published, " +
    "views, reactions, comments; email, in-app, feature requests, roadmap, NPS, Knowledge Base, tours), the 5 most " +
    "viewed posts, up to 5 least read posts, post views by source (each widget, the portal) and readers " +
    "(sessions, devices, countries). prev_* values are the previous period of the same length. A product the " +
    "workspace does not have is left out; a block the app could not answer is named in `unavailable`. A null " +
    "number is not known, never 0. Pass `daily: true` for per-day rows. Numbers are cached by the app for up to " +
    "10 minutes. For one post in depth use get_post_performance.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    days: z.number().int().optional().describe("The range: 7, 30 or 90 days ending today (default 30)"),
    daily: z.boolean().optional().describe("Also return per-day rows of the daily series (default false)"),
  },
  handler: async ({ project_id, days = 30, daily = false }, { client }) => {
    if (!DAYS.includes(days)) throw new ValidationError(`days must be 7, 30 or 90, got ${days}.`);

    const data = await client.graphql<OverviewResult>(BLOCKS_QUERY, { project_id, days });
    const blocks = data.overviewBlocks;
    const rangeDayList = daily ? rangeDays(blocks.range.start, blocks.range.end) : null;
    const unavailable = blocks.unavailable.map((b) => BLOCK_KEYS[b] ?? b);
    const result: Record<string, unknown> = {
      range: { days, start: blocks.range.start, end: blocks.range.end, prev_start: blocks.range.prev_start },
    };

    // A block is null when the workspace does not have the product (left out) or it failed (in unavailable).
    for (const [name, key] of Object.entries(BLOCK_KEYS)) {
      const block = blocks[name];
      if (!block) continue;
      if (name === "reach") {
        const reach = block as { widget: Record<string, unknown>; portal: Block; people: Block };
        result.reach = {
          widget: withDaily(reach.widget, rangeDayList, ["loads", "opens"], "loads"),
          ...(reach.portal ? { portal: withDaily(reach.portal, rangeDayList, ["views"], "views") } : {}),
          ...(reach.people ? { people: reach.people } : {}),
        };
      } else {
        result[key] = withDaily(block, rangeDayList, ["views"], "views");
      }
    }

    // Posts' cards (top, least read, sources) only for a workspace with a changelog.
    if (blocks.posts || blocks.unavailable.includes("posts")) {
      const range = { start_date: blocks.range.start, end_date: blocks.range.end };
      const [top, leastRead, sources] = await Promise.all([
        settle(postStatsReport(client, project_id, range.start_date, range.end_date, 5)),
        settle(
          client.graphql<{ leastReadPosts: unknown[] }>(
            `query LeastRead($project_id: ID!, $date_range: DateRange!) {
               leastReadPosts(project_id: $project_id, date_range: $date_range) {
                 post_id title visible_at targeted views link_clicks reactions comments
               }
             }`,
            { project_id, date_range: range }
          )
        ),
        settle(
          client.graphql<{ postViewsBySource: unknown[] }>(
            `query Sources($input: AnalyticsInput!) {
               postViewsBySource(input: $input) { surface surface_id views people }
             }`,
            { input: { project_id, ...range } }
          )
        ),
      ]);
      if (top) result.top_posts = top.posts;
      else unavailable.push("top_posts");
      if (leastRead) result.least_read_posts = leastRead.leastReadPosts;
      else unavailable.push("least_read_posts");
      if (sources) result.sources = sources.postViewsBySource;
      else unavailable.push("sources");
    }

    // Readers are null when the plan has no Audience (then reach.people is null too) or analytics failed.
    const reachPeople = (blocks.reach as { people?: Block } | null)?.people;
    if (data.overviewAudience) result.readers = data.overviewAudience;
    else if (reachPeople) unavailable.push("readers");

    result.unavailable = unavailable;
    // Numbers the analytics service did not answer inside a block that did: null, named in the note.
    const nulls = [
      (blocks.reach as { widget?: { loads?: unknown } } | null)?.widget?.loads === null && "widget loads and opens",
      (blocks.posts as { views?: unknown } | null)?.views === null && "post views",
      (blocks.inApp as { shows?: unknown } | null)?.shows === null && "in-app shows and clicks",
    ].filter((x): x is string => !!x);
    const missing = [...unavailable, ...nulls];
    if (missing.length) result.note = `Not available right now: ${missing.join(", ")}. Try again in a few minutes.`;
    return result;
  },
});
