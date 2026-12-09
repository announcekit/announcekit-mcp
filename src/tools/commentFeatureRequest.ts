/**
 * comment_feature_request — Adds a team comment to a feature request, public
 * (shown on the portal) or internal (team only).
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";

interface Result {
  commentFeatureRequest: { id: string };
}

export default defineTool({
  name: "comment_feature_request",
  title: "Comment on Feature Request",
  description:
    "Adds a comment to a feature request as the team. status is the comment's visibility: public (the default) " +
    "is shown on the feature request portal; internal is seen by the team only. The workspace's team is " +
    "notified (email, Slack, webhooks as set up); voters are not. Use reply_feature_request to email the " +
    "author, commenters or voters instead.",
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    feature_request_id: z.string().describe("The feature request ID"),
    content: z.string().describe("Comment text"),
    status: z
      .enum(["public", "internal"])
      .optional()
      .describe("Visibility of the comment: public (default, shown on the portal) or internal (team only)"),
  },
  handler: async ({ project_id, feature_request_id, content, status }, { client }) => {
    const data = await client.graphql<Result>(
      `mutation CommentFR($project_id:ID!,$feature_request_id:ID!,$content:String!,$status:String){
         commentFeatureRequest(project_id:$project_id,feature_request_id:$feature_request_id,content:$content,status:$status){ id }
       }`,
      { project_id, feature_request_id, content, status },
    );
    return { commented: true, feature_request_id: data.commentFeatureRequest.id };
  },
});
