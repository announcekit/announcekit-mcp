/**
 * list_posts — Lists the posts (announcements) in a project.
 * Returns status, title, and date. For an overview or to find a specific post.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { summarizeTargeting, widgetNames } from "./widgetTargeting.js";
import { hasMore } from "./listCommon.js";

const POST_STATUSES = ["Live", "Draft", "Scheduled", "Expired", "Paused", "Archived"] as const;

interface PostsResult {
  posts: {
    count: number;
    page: number;
    pages: number;
    list: Array<{
      id: string;
      status: string | null;
      is_draft: boolean;
      is_archived: boolean | null;
      visible_at: string;
      segment_filters: string | null;
      defaultContent: { title: string };
    }>;
  };
}

export default defineTool({
  name: "list_posts",
  title: "List Posts",
  description:
    "Lists the posts (announcements) in a project. For each post it returns " +
    "the status (Live/Draft/Scheduled/Expired/Paused/Archived), is_archived, title, visibility date, " +
    "and which widgets it is limited to. Supports pagination and a " +
    "keyword, status and label filter. Archived posts are left out unless status is 'Archived'.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID (obtained from list_projects)"),
    page: z.number().int().min(0).optional().describe("Page number, starting at 0 (default 0)"),
    query: z.string().optional().describe("Keyword search in the title"),
    status: z
      .enum(POST_STATUSES)
      .optional()
      .describe("Filter by status (archived posts appear only with Archived)"),
    postStatus: z.string().optional().describe("Same as status, as free text; status wins when both are given"),
    label_ids: z.array(z.string()).optional().describe("Only posts with any of these labels (ids from list_labels)"),
  },
  handler: async ({ project_id, page, query, status, postStatus, label_ids }, { client }) => {
    const data = await client.graphql<PostsResult>(
      `query ListPosts($project_id: ID!, $page: Int, $query: String, $postStatus: String, $labels: [ID!]) {
         posts(project_id: $project_id, page: $page, query: $query, postStatus: $postStatus, labels: $labels) {
           count
           page
           pages
           list {
             id
             status
             is_draft
             is_archived
             visible_at
             segment_filters
             defaultContent { title }
           }
         }
       }`,
      { project_id, page, query, postStatus: status ?? postStatus, labels: label_ids?.length ? label_ids : undefined }
    );
    const widgets = await widgetNames(client, project_id, data.posts.list.map((post) => post.segment_filters));
    return {
      ...data.posts,
      has_more: hasMore(data.posts.page, data.posts.pages),
      list: data.posts.list.map(({ segment_filters, ...post }) => ({
        ...post,
        targeting: summarizeTargeting(segment_filters, widgets),
      })),
    };
  },
});
