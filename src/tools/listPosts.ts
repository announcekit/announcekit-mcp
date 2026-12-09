/**
 * list_posts — Lists the posts (announcements) in a project.
 * Returns status, title, and date. For an overview or to find a specific post.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import { summarizeTargeting, widgetNames } from "./widgetTargeting.js";
import { hasMore } from "./listCommon.js";
import { kindOf } from "./boosterPost.js";

const POST_STATUSES = ["Live", "Draft", "Scheduled", "Expired", "Paused", "Archived"] as const;
const TYPES = ["post", "in_app", "nps", "all"] as const;

interface PostsResult {
  posts: {
    count: number;
    page: number;
    pages: number;
    list: Array<{
      id: string;
      type: string | null;
      status: string | null;
      is_draft: boolean;
      is_archived: boolean | null;
      visible_at: string;
      flags: string[];
      segment_filters: string | null;
      defaultContent: { title: string };
    }>;
  };
}

/** The Posts view filter: type, status and labels in one condition list (the only way to list in-app messages with a status). */
function viewFilter(type: "in_app" | "all", status: string | undefined, labels: string[] | undefined): string {
  const conds: Array<{ p: string; op: string; v: string[] }> = [
    { p: "type", op: "is", v: type === "in_app" ? ["notification"] : ["post", "notification"] },
  ];
  if (status) conds.push({ p: "status", op: "is", v: [status.toLowerCase()] });
  if (labels?.length) conds.push({ p: "label", op: "is", v: labels });
  return JSON.stringify({ v: 1, conds });
}

export default defineTool({
  name: "list_posts",
  title: "List Posts",
  description:
    "Lists the posts (announcements) in a project. For each post it returns its type " +
    "(post, notification for an in-app message with its kind, nps), the status " +
    "(Live/Draft/Scheduled/Expired/Paused/Archived), is_archived, title, visibility date, " +
    "and which widgets it is limited to. Supports pagination and a " +
    "keyword, status and label filter. Archived posts are left out unless status is 'Archived'. " +
    "type: post (changelog posts, the default), in_app (in-app messages), nps (NPS surveys, no status filter), " +
    "all (changelog posts and in-app messages; NPS surveys only with type nps).",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID (obtained from list_projects)"),
    page: z.number().int().min(0).optional().describe("Page number, starting at 0 (default 0)"),
    query: z.string().optional().describe("Keyword search in the title"),
    type: z.enum(TYPES).optional().describe("post (default), in_app, nps or all (without NPS surveys)"),
    status: z
      .enum(POST_STATUSES)
      .optional()
      .describe("Filter by status (archived posts appear only with Archived)"),
    postStatus: z.string().optional().describe("Same as status, as free text; status wins when both are given"),
    label_ids: z.array(z.string()).optional().describe("Only posts with any of these labels (ids from list_labels)"),
  },
  handler: async ({ project_id, page, query, type, status, postStatus, label_ids }, { client }) => {
    const labels = label_ids?.length ? label_ids : undefined;
    const vars: Record<string, unknown> = { project_id, page, query };
    if (!type || type === "post") {
      Object.assign(vars, { postStatus: status ?? postStatus, labels });
    } else {
      const wanted = status ?? (postStatus ? POST_STATUSES.find((s) => s.toLowerCase() === postStatus.trim().toLowerCase()) : undefined);
      if (postStatus && !wanted) throw new ValidationError(`Unknown status "${postStatus}": use one of ${POST_STATUSES.join(", ")}.`);
      if (type === "nps") {
        // The API lists surveys only through this slot, so it cannot also filter by status.
        if (wanted) throw new ValidationError("type nps cannot be combined with a status: leave status out.");
        Object.assign(vars, { postStatus: "Nps", labels });
      } else {
        vars.filter = viewFilter(type, wanted, labels);
      }
    }
    const data = await client.graphql<PostsResult>(
      `query ListPosts($project_id: ID!, $page: Int, $query: String, $postStatus: String, $labels: [ID!], $filter: JSONObject) {
         posts(project_id: $project_id, page: $page, query: $query, postStatus: $postStatus, labels: $labels, filter: $filter) {
           count
           page
           pages
           list {
             id
             type
             status
             is_draft
             is_archived
             visible_at
             flags
             segment_filters
             defaultContent { title }
           }
         }
       }`,
      vars,
    );
    const widgets = await widgetNames(client, project_id, data.posts.list.map((post) => post.segment_filters));
    return {
      ...data.posts,
      has_more: hasMore(data.posts.page, data.posts.pages),
      list: data.posts.list.map(({ segment_filters, flags, ...post }) => ({
        ...post,
        type: post.type ?? "post",
        ...(post.type === "notification" ? { kind: kindOf(flags) } : {}),
        targeting: summarizeTargeting(segment_filters, widgets),
      })),
    };
  },
});
