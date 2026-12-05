/**
 * unarchive_post — Brings an archived post back as a draft, the dashboard's Unarchive. Publishing it again is a
 * separate, explicit step (publish_post).
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { archiveAction } from "./postCommon.js";

export default defineTool({
  name: "unarchive_post",
  title: "Unarchive Post",
  description:
    "Brings an archived post back as a draft (find archived posts with list_posts and postStatus 'Archived'). " +
    "It does not go live: publish_post makes it live again, only when the user asks.",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    post_id: z.string().describe("The archived post's ID (from list_posts with postStatus 'Archived')"),
  },
  handler: async ({ project_id, post_id }, { client }) => {
    const { changed, post } = await archiveAction(client, project_id, post_id, "unarchive");
    return {
      archived: !!post.is_archived,
      post,
      note: changed
        ? "Unarchived: the post is back as a draft. publish_post makes it live again."
        : "Not archived, nothing changed.",
    };
  },
});
