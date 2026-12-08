/**
 * list_feature_requests — Lists feature requests with vote/comment counts.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { hasMore } from "./listCommon.js";

// The app answers every request on each call and counts pages of 20; the tool cuts that page.
const PER_PAGE = 20;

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
    "follows. Good for 'what do users want most?'.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    sort_by: z.enum(["TOP", "TRENDING", "NEW"]).optional().describe("Sort order (default NEW)"),
    page: z.number().int().min(0).optional().describe("Page number, starting at 0"),
  },
  handler: async ({ project_id, sort_by, page }, { client }) => {
    const data = await client.graphql<FeatureRequestsResult>(
      `query ListFeatureRequests($project_id: ID!, $sort_by: FeatureRequestSortBy!, $page: Int) {
         featureRequests(project_id: $project_id, sort_by: $sort_by, page: $page) {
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
      { project_id, sort_by: sort_by ?? "NEW", page },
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
