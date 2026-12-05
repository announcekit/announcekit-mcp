/**
 * duplicate_post — Makes a draft copy of a changelog post, as the dashboard's Duplicate does: every language with
 * "Copy of " before its title, the same labels, targeting and links; email off, no expiry, no cover, not pinned,
 * no boosters, no publish date. Body images already live in AnnounceKit, so they are not copied again.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import { SAVE_POST_FIELDS, type SavePostResult } from "./postCommon.js";
import { postResult, withBoosters } from "./publishSummary.js";

interface SourcePost {
  post: {
    type: string | null;
    flags: string[];
    external_url: string | null;
    is_feedback_disabled: boolean;
    segment_filters: string | Record<string, unknown> | null;
    labels: Array<{ label: { id: string } }>;
    kb_articles: Array<{ id: string }>;
    related_roadmap: Array<{ id: string }>;
    related_feature_requests: Array<{ id: string }>;
    contents: Array<{ locale_id: string; title: string | null; body: string; summary: string | null }>;
  };
}

export default defineTool({
  name: "duplicate_post",
  title: "Duplicate Post",
  description:
    "Creates a DRAFT copy of a changelog post, like the dashboard's Duplicate: every language is copied with " +
    "\"Copy of \" before the title, with the same labels and targeting. The copy has email off, no expiry, no " +
    "cover image, no pin, no boosters and no publish date. Returns the new post and its edit_url.",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    post_id: z.string().describe("The ID of the post to copy (from list_posts)"),
  },
  handler: async ({ project_id, post_id }, { client }) => {
    const { post: source } = await client.graphql<SourcePost>(
      `query DuplicateSource($project_id: ID!, $post_id: ID!) {
         post(project_id: $project_id, post_id: $post_id) {
           type
           flags
           external_url
           is_feedback_disabled
           segment_filters
           labels { label { id } }
           kb_articles { id }
           related_roadmap { id }
           related_feature_requests { id }
           contents { locale_id title body summary }
         }
       }`,
      { project_id, post_id },
    );
    if ((source.type ?? "post") !== "post") {
      throw new ValidationError("Only changelog posts can be duplicated, not in-app notifications or NPS surveys.");
    }

    const data = await client.graphql<SavePostResult>(
      `mutation DuplicatePost(
         $project_id: ID!
         $contents: [PostContentInput!]!
         $labels: [ID!]
         $flags: [String!]
         $segment_filters: JSONObject
         $external_url: String
         $is_feedback_disabled: Boolean
         $kb_article_ids: [ID!]
         $related_issue_ids: [ID!]
         $related_feature_request_ids: [ID!]
       ) {
         savePost(
           project_id: $project_id
           contents: $contents
           is_draft: true
           is_pushed: false
           is_pinned: false
           labels: $labels
           flags: $flags
           segment_filters: $segment_filters
           external_url: $external_url
           is_feedback_disabled: $is_feedback_disabled
           kb_article_ids: $kb_article_ids
           related_issue_ids: $related_issue_ids
           related_feature_request_ids: $related_feature_request_ids
         ) {
           ${SAVE_POST_FIELDS}
         }
       }`,
      {
        project_id,
        contents: source.contents.map((c) => ({
          locale_id: c.locale_id,
          title: `Copy of ${c.title ?? ""}`,
          body: c.body,
          summary: c.summary,
        })),
        labels: source.labels.map((l) => l.label.id),
        flags: withBoosters(source.flags, []),
        // The API takes targeting as a JSON string (see widgetTargeting.ts); pass it on as read.
        segment_filters:
          source.segment_filters == null || typeof source.segment_filters === "string"
            ? source.segment_filters
            : JSON.stringify(source.segment_filters),
        external_url: source.external_url,
        is_feedback_disabled: source.is_feedback_disabled,
        kb_article_ids: source.kb_articles.map((a) => a.id),
        related_issue_ids: source.related_roadmap.map((i) => i.id),
        related_feature_request_ids: source.related_feature_requests.map((f) => f.id),
      },
    );

    const { edit_url, ...post } = postResult(data.savePost);
    return {
      created: true,
      copied_from: post_id,
      post,
      edit_url,
      locales: source.contents.map((c) => c.locale_id),
      note: "Saved as a DRAFT copy. Review it in the dashboard (edit_url) and publish it only when the user asks.",
    };
  },
});
