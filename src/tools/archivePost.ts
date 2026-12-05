/**
 * archive_post — Takes one post out of the portal and widgets, the dashboard's Archive. The post and its analytics
 * are kept; unarchive_post brings it back as a draft. This server never deletes.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import { archiveAction } from "./postCommon.js";

export default defineTool({
  name: "archive_post",
  title: "Archive Post",
  description:
    "Archives one post: it leaves the changelog page and widgets, its analytics are kept, and unarchive_post " +
    "brings it back as a draft. Use this when the user wants a post removed (this server never deletes). " +
    "Archiving a live or scheduled post also needs the \"Publish & send\" permission. NPS surveys cannot be archived.",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    post_id: z.string().describe("The post ID (from list_posts)"),
  },
  handler: async ({ project_id, post_id }, { client }) => {
    const { changed, post } = await archiveAction(client, project_id, post_id, "archive");
    if (!changed && !post.is_archived) throw new ValidationError("This post cannot be archived (NPS surveys cannot be archived).");
    return {
      archived: true,
      post,
      note: changed
        ? "Archived: the post left the changelog page and widgets, its analytics are kept. unarchive_post brings it back as a draft."
        : "Already archived. unarchive_post brings it back as a draft.",
    };
  },
});
