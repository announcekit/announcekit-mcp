/**
 * get_article — One Knowledge Base article in full: every language, state,
 * folder, labels, slug, SEO fields, totals and its addresses.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import {
  KB_FOLDER_FIELDS,
  type KbFolderRecord,
  folderNames,
  folderRef,
  kbEditUrl,
  kbPortalBase,
  kbPublicUrl,
  kbStatus,
} from "./kbCommon.js";

interface ArticleRecord {
  id: string;
  folder_id: string | null;
  is_draft: boolean;
  is_archived: boolean;
  publish_at: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  slug: string;
  custom_slug: string | null;
  seo_title: string | null;
  seo_description: string | null;
  views_total: number;
  helpful_yes_total: number;
  helpful_no_total: number;
  labels: Array<{ id: string; name: string }>;
  contents: Array<{ locale_id: string; title: string; body: string | null; summary: string | null }>;
}

export default defineTool({
  name: "get_article",
  title: "Get Knowledge Base Article",
  description:
    "Reads one Knowledge Base article in full: title, body (HTML) and summary in every language (default_locale is " +
    "the workspace's default), status (draft, scheduled, published or archived) with publish_at and published_at, " +
    "folder, labels, slug, SEO fields, lifetime views and helpful votes, url (the public page, only when published " +
    "and not archived) and edit_url (the article's editor in the dashboard).",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    article_id: z.string().describe("The article ID (from list_articles)"),
  },
  handler: async ({ project_id, article_id }, { client }) => {
    const data = await client.graphql<{
      project: { locale: string };
      knowledgeBaseFolders: KbFolderRecord[];
      knowledgeBaseArticle: ArticleRecord;
    }>(
      `query GetArticle($project_id: ID!, $article_id: ID!) {
         project(project_id: $project_id) { locale }
         ${KB_FOLDER_FIELDS}
         knowledgeBaseArticle(project_id: $project_id, article_id: $article_id) {
           id folder_id is_draft is_archived publish_at published_at created_at updated_at
           slug custom_slug seo_title seo_description
           views_total helpful_yes_total helpful_no_total
           labels { id name }
           contents { locale_id title body summary }
         }
       }`,
      { project_id, article_id },
    );
    const a = data.knowledgeBaseArticle;
    const locale = data.project.locale;
    const base = !a.is_draft && !a.is_archived ? await kbPortalBase(client, project_id) : null;
    const contents = [...a.contents].sort((x, y) => Number(y.locale_id === locale) - Number(x.locale_id === locale));
    return {
      id: String(a.id),
      status: kbStatus(a),
      publish_at: a.publish_at,
      published_at: a.published_at,
      created_at: a.created_at,
      updated_at: a.updated_at,
      default_locale: locale,
      languages: contents.map((c) => ({ locale: c.locale_id, title: c.title, summary: c.summary, body: c.body })),
      folder: folderRef(a.folder_id, folderNames(data.knowledgeBaseFolders, locale)),
      labels: a.labels.map((l) => ({ id: String(l.id), name: l.name })),
      slug: a.slug,
      custom_slug: a.custom_slug,
      seo_title: a.seo_title,
      seo_description: a.seo_description,
      views: a.views_total,
      helpful_yes: a.helpful_yes_total,
      helpful_no: a.helpful_no_total,
      url: kbPublicUrl(base, a),
      edit_url: kbEditUrl(String(a.id)),
    };
  },
});
