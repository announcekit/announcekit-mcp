/**
 * create_article — A new Knowledge Base article, always a draft, in the
 * workspace's default language.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { SAVE_KB_ARTICLE_MUTATION, type SavedKbArticle, kbArticleResult } from "./kbCommon.js";
import { copyBodyImages, imagesHelp, imagesNote } from "./postImages.js";

export default defineTool({
  name: "create_article",
  title: "Create Knowledge Base Article",
  description:
    "Creates a Knowledge Base article as a DRAFT in the workspace's default language (add other languages with " +
    "update_article and locale). Publishing is a separate step (publish_article), only when the user asks. " +
    "Returns the article with its edit_url. " +
    imagesHelp(false, "article"),
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    title: z.string().describe("Title, plain text"),
    body: z.string().describe("Body, HTML. Outside <img> images are copied into AnnounceKit."),
    summary: z.string().optional().describe("Short summary shown in lists and search"),
    folder_id: z.string().optional().describe("Folder id (from list_kb_folders); omit for no folder"),
    slug: z
      .string()
      .optional()
      .describe("Custom address slug: lowercase letters, numbers and dashes, at most 200 characters, unique in the workspace"),
    seo_title: z.string().optional().describe("SEO page title"),
    seo_description: z.string().optional().describe("SEO meta description"),
    label_ids: z.array(z.string()).optional().describe("Label ids (from list_labels)"),
  },
  handler: async (args, { client }) => {
    const { project } = await client.graphql<{ project: { locale: string } }>(
      `query ProjectLocale($project_id: ID!) { project(project_id: $project_id) { locale } }`,
      { project_id: args.project_id },
    );
    const images = await copyBodyImages(client, args.project_id, [args.body]);
    const vars: Record<string, unknown> = {
      project_id: args.project_id,
      is_draft: true,
      contents: [
        {
          locale_id: project.locale,
          title: args.title,
          body: images.bodies[0],
          ...(args.summary !== undefined ? { summary: args.summary } : {}),
        },
      ],
    };
    for (const key of ["folder_id", "slug", "seo_title", "seo_description", "label_ids"] as const) {
      if (args[key] !== undefined) vars[key] = args[key];
    }
    const data = await client.graphql<{ saveKnowledgeBaseArticle: SavedKbArticle }>(SAVE_KB_ARTICLE_MUTATION, vars);
    const article = kbArticleResult(data.saveKnowledgeBaseArticle, project.locale);
    const notCopied = images.images_not_copied;
    return {
      created: true,
      article,
      ...(notCopied.length ? { images_not_copied: notCopied, note: imagesNote(notCopied, article.edit_url) } : {}),
    };
  },
});
