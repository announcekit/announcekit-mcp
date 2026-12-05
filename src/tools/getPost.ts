/**
 * get_post — Reads a single post in full detail (all locales, labels, dates).
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { summarizeTargeting } from "./widgetTargeting.js";
import { ApiError, RateLimitError } from "../core/errors.js";
import { boostersOf, draftSummary } from "./publishSummary.js";

interface PostResult {
  post: {
    id: string;
    status: string | null;
    is_draft: boolean;
    is_pinned: boolean;
    is_pushed: boolean;
    flags: string[];
    created_at: string;
    visible_at: string;
    expire_at: string | null;
    external_url: string | null;
    edit_url: string;
    image: { src: string } | null;
    segment_filters: string | null;
    labels: Array<{ label: { id: string; name: string } }>;
    contents: Array<{
      locale_id: string;
      title: string;
      body: string;
      summary: string | null;
      url: string;
    }>;
  };
}

export default defineTool({
  name: "get_post",
  title: "Get Post",
  description:
    "Reads a single post in full detail: status, dates, labels, which widgets it " +
    "is limited to, the cover image, the title/body for every locale, and edit_url " +
    "(the post's editor in the dashboard), its email switch and boosters. For a draft, publish_summary says " +
    "what publishing it with its stored options would do. Use before editing, translating, or reviewing a post.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    post_id: z.string().describe("The post ID (from list_posts)"),
  },
  handler: async ({ project_id, post_id }, { client }) => {
    const data = await client.graphql<PostResult>(
      `query GetPost($project_id: ID!, $post_id: ID!) {
         post(project_id: $project_id, post_id: $post_id) {
           id
           status
           is_draft
           is_pinned
           is_pushed
           flags
           created_at
           visible_at
           expire_at
           external_url
           edit_url
           image { src(size: "original") }
           segment_filters
           labels { label { id name } }
           contents { locale_id title body summary url }
         }
       }`,
      { project_id, post_id },
    );
    // Its own request: widgets need Workspace setup, and a refused field fails the whole document.
    const widgets = await client
      .graphql<{ widgets: Array<{ id: string; name: string }> }>(
        `query GetPostWidgets($project_id: ID!) { widgets(project_id: $project_id) { id name } }`,
        { project_id },
      )
      .then(
        (d) => d.widgets,
        (e) => {
          if (e instanceof ApiError && !(e instanceof RateLimitError)) return [];
          throw e;
        },
      );
    const { segment_filters, image, flags, is_pushed, ...p } = data.post;
    return {
      ...p,
      email_subscribers: is_pushed,
      boosters: boostersOf(flags),
      ...(image ? { cover_image: image.src } : {}),
      labels: p.labels.map((l) => l.label),
      targeting: summarizeTargeting(segment_filters, widgets),
      ...(p.is_draft ? { publish_summary: await draftSummary(client, project_id, post_id) } : {}),
    };
  },
});
