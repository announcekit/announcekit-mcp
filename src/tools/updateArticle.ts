/**
 * update_article — Edits a Knowledge Base article. Only what is sent changes:
 * other languages, folder, labels, slug and the published state stay as stored.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import { SAVE_KB_ARTICLE_MUTATION, type SavedKbArticle, kbArticleResult } from "./kbCommon.js";
import { copyBodyImages, imagesHelp, imagesNote } from "./postImages.js";
import { type ProjectLocaleFields, matchEnabledLocale, toProjectLocales } from "./projectLocales.js";

export default defineTool({
  name: "update_article",
  title: "Update Knowledge Base Article",
  description:
    "Edits a Knowledge Base article (draft or live). Pass only what you want to change; everything else is kept. " +
    "locale picks the language of title, body and summary (default: the workspace's default language; another " +
    "enabled language adds or updates that translation, and a new one needs both title and body). " +
    "archived: true takes the article off the public Knowledge Base, archived: false brings it back; there is no " +
    "delete. Never publishes: use publish_article. Editing or archiving a live or scheduled article needs the " +
    "Publish & send permission. " +
    imagesHelp(false, "article"),
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    article_id: z.string().describe("The article ID (from list_articles)"),
    locale: z.string().optional().describe("Language of title/body/summary; defaults to the workspace's default language"),
    title: z.string().optional().describe("New title, plain text"),
    body: z.string().optional().describe("New body, HTML. Outside <img> images are copied into AnnounceKit."),
    summary: z.string().optional().describe('New summary; "" clears it'),
    folder_id: z.string().optional().describe('Move to this folder (from list_kb_folders); "none" for no folder'),
    slug: z
      .string()
      .optional()
      .describe('New custom slug (lowercase letters, numbers and dashes); "" goes back to the generated slug'),
    seo_title: z.string().optional().describe('SEO page title; "" clears it'),
    seo_description: z.string().optional().describe('SEO meta description; "" clears it'),
    label_ids: z.array(z.string()).optional().describe("Replace the labels with these ids (from list_labels); [] removes them"),
    archived: z.boolean().optional().describe("true takes the article off the public Knowledge Base; false brings it back"),
  },
  handler: async (args, { client }) => {
    const editsText = args.title !== undefined || args.body !== undefined || args.summary !== undefined;
    if (args.locale !== undefined && !editsText) {
      throw new ValidationError("locale applies to title, body and summary: send at least one of them with it.");
    }
    const vars: Record<string, unknown> = { project_id: args.project_id, article_id: args.article_id, partial: true };
    if (args.folder_id !== undefined) vars.folder_id = args.folder_id === "none" ? null : args.folder_id;
    if (args.slug !== undefined) vars.slug = args.slug;
    if (args.seo_title !== undefined) vars.seo_title = args.seo_title;
    if (args.seo_description !== undefined) vars.seo_description = args.seo_description;
    if (args.label_ids !== undefined) vars.label_ids = args.label_ids;
    if (args.archived !== undefined) vars.is_archived = args.archived;
    if (!editsText && Object.keys(vars).length === 3) {
      throw new ValidationError("Nothing to change: send at least one field to update.");
    }

    const data = await client.graphql<{
      project: ProjectLocaleFields;
      knowledgeBaseArticle: { contents: Array<{ locale_id: string; title: string }> };
    }>(
      `query ArticleTexts($project_id: ID!, $article_id: ID!) {
         project(project_id: $project_id) { locale locales { locale_id } }
         knowledgeBaseArticle(project_id: $project_id, article_id: $article_id) { contents { locale_id title } }
       }`,
      { project_id: args.project_id, article_id: args.article_id },
    );
    const locales = toProjectLocales(data.project);

    let images: Awaited<ReturnType<typeof copyBodyImages>> | undefined;
    if (editsText) {
      const localeId = args.locale ? matchEnabledLocale(locales, args.locale) : locales.defaultLocale;
      const stored = data.knowledgeBaseArticle.contents.find((c) => c.locale_id === localeId);
      // The app keeps a left-out body or summary, but a content always carries its title.
      if (!stored && (args.title === undefined || args.body === undefined)) {
        throw new ValidationError(`The article has no '${localeId}' version yet: send both title and body to add it.`);
      }
      if (args.body !== undefined) images = await copyBodyImages(client, args.project_id, [args.body]);
      vars.contents = [
        {
          locale_id: localeId,
          title: args.title ?? stored!.title,
          ...(images ? { body: images.bodies[0] } : {}),
          ...(args.summary !== undefined ? { summary: args.summary } : {}),
        },
      ];
    }

    const saved = await client.graphql<{ saveKnowledgeBaseArticle: SavedKbArticle }>(SAVE_KB_ARTICLE_MUTATION, vars);
    const article = kbArticleResult(saved.saveKnowledgeBaseArticle, locales.defaultLocale);
    const notCopied = images?.images_not_copied ?? [];
    return {
      updated: true,
      article,
      ...(notCopied.length ? { images_not_copied: notCopied, note: imagesNote(notCopied, article.edit_url) } : {}),
    };
  },
});
