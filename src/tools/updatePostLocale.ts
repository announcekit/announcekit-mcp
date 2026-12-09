/**
 * update_post_locale — Writes the title/body for ONE locale of a post. The main
 * use case is adding translations: translate the content and store it under
 * the target locale.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import { copyBodyImages, imagesHelp, imagesNote } from "./postImages.js";
import { editUrlOf } from "./postCommon.js";

interface UpdateLocaleResult {
  updatePostLocale: boolean;
}

interface ProjectLocalesResult {
  project: { locales: Array<{ locale_id: string }> };
  post: { id: string; type: string | null; edit_url: string };
}

export default defineTool({
  name: "update_post_locale",
  title: "Update Post Locale",
  description:
    "Sets the title and body of a post for a specific locale — typically to add " +
    "or update a translation. The project must have the locale enabled. Read the " +
    "post first with get_post to see existing locales. " +
    imagesHelp(false),
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    post_id: z.string().describe("The post ID"),
    locale: z.string().describe("Target locale id, e.g. 'de', 'es', 'tr'"),
    title: z.string().describe("Title in the target language"),
    body: z
      .string()
      .describe("Body in the target language (HTML supported). Outside <img> images are copied into AnnounceKit."),
  },
  handler: async ({ project_id, post_id, locale, title, body }, { client }) => {
    // Validate the locale before the mutation: the backend only accepts locales
    // already enabled on the project and otherwise throws an opaque
    // "Unrecognized project locale". Surface a clear, actionable error instead.
    const { project, post } = await client.graphql<ProjectLocalesResult>(
      `query ProjectLocales($project_id: ID!, $post_id: ID!) {
         project(project_id: $project_id) { locales { locale_id } }
         post(project_id: $project_id, post_id: $post_id) { id type edit_url }
       }`,
      { project_id, post_id },
    );
    const available = project.locales.map((l) => l.locale_id);
    const matched = available.find((id) => id.toLowerCase() === locale.toLowerCase());
    if (!matched) {
      throw new ValidationError(
        `Locale '${locale}' is not enabled on this project. ` +
          `Available locales: ${available.length ? available.join(", ") : "(none)"}. ` +
          `Enable it in the project's locale settings first.`,
      );
    }

    const images = await copyBodyImages(client, project_id, [body]);
    const data = await client.graphql<UpdateLocaleResult>(
      `mutation UpdatePostLocale($project_id: ID!, $post_id: ID!, $locale_id: String!, $title: String!, $body: String!) {
         updatePostLocale(project_id: $project_id, post_id: $post_id, locale_id: $locale_id, title: $title, body: $body)
       }`,
      { project_id, post_id, locale_id: matched, title, body: images.bodies[0] },
    );
    const notCopied = images.images_not_copied;
    const edit_url = editUrlOf(post);
    return {
      updated: data.updatePostLocale,
      post_id,
      locale: matched,
      edit_url,
      ...(notCopied.length ? { images_not_copied: notCopied, note: imagesNote(notCopied, edit_url) } : {}),
    };
  },
});
