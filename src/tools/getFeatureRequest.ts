/**
 * get_feature_request — One feature request with its languages, labels, roadmap
 * link, discussion and sent replies.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ApiError } from "../core/errors.js";

const MAX_COMMENTS = 50;

interface Result {
  project: { locale: string };
  featureRequest: {
    id: string;
    created_at: string;
    is_approved: boolean;
    is_archived: boolean;
    is_internal: boolean;
    issue_id: string | null;
    user_info: { name: string } | null;
    stats: { votes: number; comments: number };
    labels: Array<{ label: { id: string; name: string } }>;
    contents: Array<{ locale_id: string | null; title: string | null; summary: string | null }>;
  };
  // Public and internal, oldest first (the API orders by id).
  featureRequestComments: Array<{
    id: string;
    created_at: string;
    content: string;
    status: string;
    is_admin: boolean | null;
    user_info: { name: string } | null;
  }>;
  featureRequestReplies: Array<{
    id: string;
    created_at: string;
    subject: string | null;
    content: string | null;
    subscriber_type: string | null;
  }>;
}

type RoadmapItem = { id: string; title: string; due_at: string | null; status: { id: string; name: string } };

export default defineTool({
  name: "get_feature_request",
  title: "Get Feature Request",
  description:
    "Reads one feature request: its title and text in every language (default_locale is the workspace's default), " +
    "whether it is approved, archived or internal, votes, labels, the roadmap item it is linked to (its column is " +
    "the request's place on the roadmap), its comments (public and internal, newest first, at most 50) and the " +
    "replies sent by email. Use it before changing, linking or replying to a request.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    feature_request_id: z.string().describe("The feature request ID (from list_feature_requests)"),
  },
  handler: async ({ project_id, feature_request_id }, { client }) => {
    const data = await client.graphql<Result>(
      `query GetFeatureRequest($project_id: ID!, $feature_request_id: ID!) {
         project(project_id: $project_id) { locale }
         featureRequest(project_id: $project_id, feature_request_id: $feature_request_id) {
           id created_at is_approved is_archived is_internal issue_id
           user_info { name }
           stats { votes comments }
           labels { label { id name } }
           contents { locale_id title summary }
         }
         featureRequestComments(project_id: $project_id, feature_request_id: $feature_request_id) {
           id created_at content status is_admin user_info { name }
         }
         featureRequestReplies(project_id: $project_id, feature_request_id: $feature_request_id) {
           id created_at subject content subscriber_type
         }
       }`,
      { project_id, feature_request_id },
    );
    const fr = data.featureRequest;

    // The linked item is read on its own: an archived or deleted item is Not Found, which is not a failure here.
    let roadmap_item: RoadmapItem | null = null;
    let roadmap_note: string | undefined;
    if (fr.issue_id) {
      try {
        const linked = await client.graphql<{ issue: RoadmapItem }>(
          `query LinkedRoadmapItem($project_id: ID!, $issue_id: ID!) {
             issue(project_id: $project_id, issue_id: $issue_id) { id title due_at status { id name } }
           }`,
          { project_id, issue_id: fr.issue_id },
        );
        roadmap_item = linked.issue;
      } catch (err) {
        if (!(err instanceof ApiError && /not found/i.test(err.message))) throw err;
        roadmap_note = `Linked to roadmap item ${fr.issue_id}, which is no longer on the roadmap (archived or deleted).`;
      }
    }

    // Newest first, so the cut at 50 drops the oldest.
    const comments = [...data.featureRequestComments].sort((a, b) => Number(b.id) - Number(a.id));
    return {
      id: fr.id,
      created_at: fr.created_at,
      author: fr.user_info?.name ?? null,
      approved: fr.is_approved,
      archived: fr.is_archived,
      internal: fr.is_internal,
      default_locale: data.project.locale,
      languages: fr.contents.map((c) => ({ locale: c.locale_id, title: c.title, summary: c.summary })),
      votes: fr.stats.votes,
      labels: fr.labels.map((l) => l.label),
      roadmap_item,
      ...(roadmap_note ? { roadmap_note } : {}),
      comment_count: comments.length,
      comments: comments.slice(0, MAX_COMMENTS).map((c) => ({
        id: c.id,
        created_at: c.created_at,
        // public: shown on the portal; internal: the team only.
        visibility: c.status,
        by_team: Boolean(c.is_admin),
        author: c.user_info?.name ?? null,
        content: c.content,
      })),
      replies: data.featureRequestReplies.map((r) => {
        // Null (a reply to the author) or the group: Recommender (the author), Commentators, Upvoters.
        const group = (r.subscriber_type ?? "author").toLowerCase();
        return {
          id: r.id,
          created_at: r.created_at,
          sent_to: group === "recommender" ? "author" : group,
          subject: r.subject,
          content: r.content,
        };
      }),
    };
  },
});
