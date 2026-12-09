/**
 * reply_feature_request — Emails a reply on a feature request to its author, or
 * to everyone who commented on or voted for it.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";

interface AuthorResult {
  // external_user_id is the feature request's author. It's null when the request
  // is anonymous/team-authored, in which case there is no one to email.
  replyFeatureRequest: { id: string; external_user_id: string | null };
}

interface GroupResult {
  replyFeatureRequestToSubscribers: { id: string };
}

export default defineTool({
  name: "reply_feature_request",
  title: "Reply to Feature Request",
  description:
    "Emails a reply on a feature request, e.g. 'we shipped this'. to: author (default) emails the person who " +
    "made the request; commentators emails every person with an email who commented on it; upvoters every " +
    "person with an email who voted for it (each address once). An email cannot be taken back: before calling, " +
    "tell the user who will receive it (the author, or all commenters or voters, with the comment or vote count " +
    "from get_feature_request) and the subject, and wait for a clear yes. The same subject and text to the same " +
    "group within 60 minutes reaches only the people not emailed yet. Use comment_feature_request for a comment " +
    "without email.",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    feature_request_id: z.string().describe("The feature request ID"),
    content: z.string().trim().min(1).max(3000).describe("Reply text, 1-3,000 characters"),
    subject: z.string().trim().min(1).describe("Email subject"),
    to: z
      .enum(["author", "commentators", "upvoters"])
      .optional()
      .describe("Who receives the email: author (default), commentators or upvoters"),
  },
  handler: async ({ project_id, feature_request_id, content, subject, to }, { client }) => {
    if (to === "commentators" || to === "upvoters") {
      const data = await client.graphql<GroupResult>(
        `mutation ReplyFRGroup($project_id:ID!,$feature_request_id:ID!,$content:String,$subject:String,$subscribers:String){
           replyFeatureRequestToSubscribers(project_id:$project_id,feature_request_id:$feature_request_id,content:$content,subject:$subject,subscribers:$subscribers){ id }
         }`,
        { project_id, feature_request_id, content, subject, subscribers: to },
      );
      return {
        replied: true,
        feature_request_id: data.replyFeatureRequestToSubscribers.id,
        sent_to: to,
        note: `Reply saved and emailed to the request's ${to} (each address once; people already emailed this reply in the last 60 minutes were skipped).`,
      };
    }
    const data = await client.graphql<AuthorResult>(
      `mutation ReplyFR($project_id:ID!,$feature_request_id:ID!,$content:String,$subject:String){
         replyFeatureRequest(project_id:$project_id,feature_request_id:$feature_request_id,content:$content,subject:$subject){ id external_user_id }
       }`,
      { project_id, feature_request_id, content, subject },
    );
    const notificationSent = Boolean(data.replyFeatureRequest.external_user_id);
    return {
      replied: true,
      feature_request_id: data.replyFeatureRequest.id,
      sent_to: "author",
      notification_sent: notificationSent,
      note: notificationSent
        ? "Reply saved and the feature request's author was notified by email."
        : "Reply saved. No notification was sent — this feature request has no external-user author to email.",
    };
  },
});
