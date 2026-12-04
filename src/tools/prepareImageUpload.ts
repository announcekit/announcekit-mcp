/**
 * prepare_image_upload — A one-time link to upload an image file from the
 * user's computer. The upload goes from the user's machine straight to
 * AnnounceKit (the model never handles the file's bytes); the answer's link is
 * then used in a post body or as cover_image_url.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { CHAT_ATTACHMENT_HELP } from "./postImages.js";

interface CreateImageUploadResult {
  createImageUpload: { upload_url: string; expires_at: string; max_bytes: number; accepted_types: string[] };
}

export default defineTool({
  name: "prepare_image_upload",
  title: "Prepare Image Upload",
  description:
    "Use when the image for a post is a FILE on the user's computer and this client can run commands " +
    "(e.g. Cursor, Claude Code, Codex). Returns a one-time upload URL (valid 15 minutes, works once) and " +
    "a ready curl command; run it with the file's path. The JSON answer has a link: put it in a post body " +
    "as <img src=\"link\"> or pass it as cover_image_url to create_post / update_post. A public image URL " +
    `needs no upload: use it directly. ${CHAT_ATTACHMENT_HELP}`,
  inputSchema: {
    project_id: z.string().describe("The project ID (from list_projects)"),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  handler: async ({ project_id }, { client }) => {
    const data = await client.graphql<CreateImageUploadResult>(
      `mutation CreateImageUpload($project_id: ID!) {
         createImageUpload(project_id: $project_id) { upload_url expires_at max_bytes accepted_types }
       }`,
      { project_id },
    );
    const u = data.createImageUpload;
    return {
      ...u,
      command: `curl -F "file=@<path>" "${u.upload_url}"`,
      note:
        "Replace <path> with the image file's path and run the command once. The answer is JSON with a link: " +
        "use it in the post body or as cover_image_url. A used or expired link answers 404; call this tool again for a new one.",
    };
  },
});
