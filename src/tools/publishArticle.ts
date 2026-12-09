/**
 * publish_article — Publishes a Knowledge Base draft now, or schedules it.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import { SAVE_KB_ARTICLE_MUTATION, type SavedKbArticle, kbArticleResult, kbPortalBase, kbPublicUrl } from "./kbCommon.js";

export default defineTool({
  name: "publish_article",
  title: "Publish Knowledge Base Article",
  description:
    "Publishes a Knowledge Base draft on the public Knowledge Base now, or schedules it with publish_at (a future " +
    "time, UTC; the article stays a draft until then). Use only when the user clearly asks to publish. An archived " +
    "article is brought back with update_article archived: false first. Returns the article and, once live, its url.",
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    article_id: z.string().describe("The article ID (from list_articles)"),
    publish_at: z
      .string()
      .optional()
      .describe("Schedule instead of publishing now: ISO datetime or YYYY-MM-DD, UTC, in the future"),
  },
  handler: async ({ project_id, article_id, publish_at }, { client }) => {
    let when: string | undefined;
    if (publish_at !== undefined) {
      const date = new Date(publish_at);
      if (isNaN(date.getTime())) {
        throw new ValidationError("publish_at must be an ISO datetime or YYYY-MM-DD (UTC), for example 2026-01-31T09:00:00Z.");
      }
      if (date.getTime() <= Date.now()) {
        throw new ValidationError("publish_at must be in the future: leave it out to publish now.");
      }
      when = date.toISOString();
    }

    const data = await client.graphql<{
      project: { locale: string };
      knowledgeBaseArticle: { is_draft: boolean; is_archived: boolean };
    }>(
      `query ArticleState($project_id: ID!, $article_id: ID!) {
         project(project_id: $project_id) { locale }
         knowledgeBaseArticle(project_id: $project_id, article_id: $article_id) { is_draft is_archived }
       }`,
      { project_id, article_id },
    );
    const state = data.knowledgeBaseArticle;
    if (state.is_archived) {
      throw new ValidationError(
        `Article ${article_id} is archived, so it would stay hidden: bring it back with update_article archived: false first.`,
      );
    }
    if (!state.is_draft) {
      throw new ValidationError(`Article ${article_id} is already published.`);
    }

    const saved = await client.graphql<{ saveKnowledgeBaseArticle: SavedKbArticle }>(SAVE_KB_ARTICLE_MUTATION, {
      project_id,
      article_id,
      partial: true,
      ...(when ? { publish_at: when } : { is_draft: false }),
    });
    const a = saved.saveKnowledgeBaseArticle;
    const base = !a.is_draft && !a.is_archived ? await kbPortalBase(client, project_id) : null;
    return {
      published: !a.is_draft,
      scheduled: a.is_draft && !!a.publish_at,
      article: kbArticleResult(a, data.project.locale),
      url: kbPublicUrl(base, a),
    };
  },
});
