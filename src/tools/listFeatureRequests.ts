/**
 * list_feature_requests — Lists feature requests with vote/comment counts,
 * filtered as the dashboard's feature request list filters them.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { dateRange, dayInput, hasMore } from "./listCommon.js";

// The app answers every request on each call and counts pages of 20; the tool cuts that page.
const PER_PAGE = 20;
const DAY = 86_400_000;

// Each state is the dashboard filter of that name, one flag of the app's FeatureRequestQuery.
const STATE_FLAG = {
  pending: "in_approvement",
  approved: "is_public",
  internal: "is_internal",
  archived: "is_archived",
} as const;

/**
 * The FeatureRequestQuery the dashboard sends: text always present (the app
 * applies an end-user segment filter to is_public without it), all four flags,
 * and created_at between date_from and the day after `until`.
 */
export function featureRequestQuery(args: {
  query?: string;
  state?: keyof typeof STATE_FLAG;
  label_ids?: string[];
  since?: string;
  until?: string;
}) {
  const range = dateRange(args.since, args.until);
  const flags = { is_internal: false, is_public: false, is_archived: false, in_approvement: false };
  if (args.state) flags[STATE_FLAG[args.state]] = true;
  return {
    text: args.query?.trim() ?? "",
    labels: args.label_ids ?? [],
    ...flags,
    date_from: range ? `${range.start_date}T00:00:00.000Z` : null,
    date_to: range ? new Date(Date.parse(`${range.end_date}T00:00:00Z`) + DAY).toISOString() : null,
  };
}

interface FeatureRequestsResult {
  featureRequests: {
    count: number;
    page: number;
    pages: number;
    list: Array<{
      id: string;
      title: string;
      summary: string | null;
      created_at: string;
      is_archived: boolean;
      is_approved: boolean;
      stats: { votes: number; comments: number };
    }>;
  };
}

export default defineTool({
  name: "list_feature_requests",
  title: "List Feature Requests",
  description:
    "Lists the project's feature requests with vote and comment counts, 20 a page. Sort by " +
    "TOP (most votes), TRENDING, or NEW. count is the total; has_more says whether another page " +
    "follows. Good for 'what do users want most?'. Filters combine, as in the dashboard: query (text in the " +
    "title or description), state, label_ids (any of them), since/until (created on those days). state: " +
    "pending = not approved yet (archived ones included); approved = approved, public and not archived; " +
    "internal = approved, internal and not archived; archived = archived. Without state, every request that is " +
    "not archived.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    sort_by: z.enum(["TOP", "TRENDING", "NEW"]).optional().describe("Sort order (default NEW)"),
    page: z.number().int().min(0).optional().describe("Page number, starting at 0"),
    query: z.string().optional().describe("Text to search in titles and descriptions"),
    state: z.enum(["pending", "approved", "internal", "archived"]).optional().describe("Only requests in this state"),
    label_ids: z.array(z.string()).optional().describe("Only requests with any of these labels (ids from list_labels)"),
    since: dayInput("Only requests created on or after this day."),
    until: dayInput("Only requests created on or before this day."),
  },
  handler: async ({ project_id, sort_by, page, ...filters }, { client }) => {
    const data = await client.graphql<FeatureRequestsResult>(
      `query ListFeatureRequests($project_id: ID!, $sort_by: FeatureRequestSortBy!, $page: Int, $query: FeatureRequestQuery) {
         featureRequests(project_id: $project_id, sort_by: $sort_by, page: $page, query: $query) {
           count
           page
           pages
           list {
             id
             title
             summary
             created_at
             is_archived
             is_approved
             stats { votes comments }
           }
         }
       }`,
      { project_id, sort_by: sort_by ?? "NEW", page, query: featureRequestQuery(filters) },
    );
    const { count, pages, list } = data.featureRequests;
    const current = page ?? 0;
    return {
      count,
      page: current,
      pages,
      list: list.slice(current * PER_PAGE, current * PER_PAGE + PER_PAGE),
      has_more: hasMore(current, pages),
    };
  },
});
