/**
 * create_post — Creates a new post (announcement) in a project.
 *
 * Safety: defaults to is_draft=true, so the AI prepares the post and the user
 * reviews/publishes it from the Announcekit UI. Uses the existing savePost
 * mutation, which keeps all server-side logic (plan limits, auth, audit log,
 * cache invalidation) intact.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { resolveTargetingInput } from "./widgetTargeting.js";
import { assertDefaultLocale, fetchProjectLocales, matchEnabledLocale } from "./projectLocales.js";
import { ValidationError } from "../core/errors.js";
import { copyBodyImages, imagesHelp, imagesNote, resolveCover } from "./postImages.js";
import { SAVE_POST_FIELDS, type SavePostResult } from "./postCommon.js";
import { checkDate, optionInputs, postResult, withBoosters, PLAN_NOTE } from "./publishSummary.js";

export default defineTool({
  name: "create_post",
  title: "Create Post",
  description:
    "Creates a new post (announcement) in a project. By default it is saved as " +
    "a DRAFT so the user can review and publish it from the Announcekit UI. " +
    "title/body/summary are the project's default-language version (see " +
    "default_locale in list_projects); pass other languages in translations. " +
    "Supports labels, scheduling via visible_at, pin, expiry, boosters, and limiting the post to specific " +
    "widgets. Only set is_draft=false to publish immediately when the user " +
    "explicitly asks to; it never emails subscribers (use publish_post or schedule_post for that). " +
    PLAN_NOTE +
    imagesHelp(true),
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID (from list_projects)"),
    title: z.string().describe("Post title"),
    body: z
      .string()
      .describe(
        "Post body. HTML is supported (e.g. <p>...</p>, <ul><li>...). Images: <img src=\"https://...\">; " +
          "outside images are copied into AnnounceKit when the post is saved.",
      ),
    summary: z.string().optional().describe("Short summary (optional)"),
    locale: z
      .string()
      .optional()
      .describe(
        "Optional. Must be the project's default locale (default_locale from list_projects); " +
          "any other value is rejected. Omit it to use the default.",
      ),
    translations: z
      .array(
        z.object({
          locale: z.string().describe("Locale id enabled on the project (locales from list_projects), not the default"),
          title: z.string().describe("Title in this language"),
          body: z.string().describe("Body in this language, HTML supported"),
          summary: z.string().optional().describe("Short summary in this language (optional)"),
        }),
      )
      .optional()
      .describe("Other language versions of the post, saved in the same call."),
    cover_image_url: z
      .string()
      .optional()
      .describe(
        "Cover image: a public image URL (copied into AnnounceKit first) or the link from prepare_image_upload. " +
          "If it cannot be copied, nothing is saved.",
      ),
    is_draft: z.boolean().optional().describe("Save as draft. Defaults to true (recommended)."),
    labels: z.array(z.string()).optional().describe("Label IDs to assign (from list_labels)."),
    kb_article_ids: z
      .array(z.string())
      .optional()
      .describe(
        "Knowledge Base articles linked to the post (ids from list_articles). Replaces the links; [] removes them; " +
          "omit to leave them. Ids that are not articles of this workspace are skipped.",
      ),
    visible_at: z.string().optional().describe("Schedule the visibility date (YYYY-MM-DD). If omitted, the post becomes visible now when published."),
    widget_ids: z
      .array(z.string())
      .optional()
      .describe(
        "Limit the post to these widgets (ids from list_widgets). Omit, or pass " +
          "an empty array, and the post appears in every widget of the project.",
      ),
    segment_filters: z
      .string()
      .optional()
      .describe(
        'Advanced: set the audience rule directly, as JSON of the form ' +
          '\'{"filter":["equal","$widget","12"]}\'. Takes precedence over widget_ids.',
      ),
    type: z
      .enum(["post", "notification", "nps"])
      .optional()
      .describe("Only 'post' (a changelog post, the default). In-app messages: create_in_app_message. NPS surveys: create_nps_survey."),
    ...optionInputs,
  },
  handler: async (args, { client }) => {
    const { project_id, title, body, summary, locale, is_draft, labels, visible_at, type } = args;
    // A post of these types needs a kind flag and a settings row, or the widget never shows it.
    if (type === "notification") {
      throw new ValidationError("create_post makes changelog posts only. Create an in-app message with create_in_app_message.");
    }
    if (type === "nps") {
      throw new ValidationError("create_post makes changelog posts only. Create an NPS survey with create_nps_survey.");
    }
    const draft = is_draft ?? true; // default: safe draft
    checkDate(args.expire_at, "expire_at");

    // The API requires a version in the project's default locale (exact id) and
    // accepts locales the project has not enabled, so check both here.
    const pl = await fetchProjectLocales(client, project_id);
    assertDefaultLocale(pl, locale, "post", "as title/body and other languages in translations");
    const contents = [{ locale_id: pl.defaultLocale, title, body, summary }];
    for (const t of args.translations ?? []) {
      const id = matchEnabledLocale(pl, t.locale);
      if (contents.some((c) => c.locale_id === id)) {
        throw new ValidationError(
          `Locale '${t.locale}' appears twice. The default language '${pl.defaultLocale}' goes in ` +
            `title/body; each translation needs a different enabled locale.`,
        );
      }
      contents.push({ locale_id: id, title: t.title, body: t.body, summary: t.summary });
    }

    // The cover first: it blocks the save, so nothing else is copied when it fails.
    const image_id = args.cover_image_url ? await resolveCover(client, project_id, args.cover_image_url) : undefined;
    const images = await copyBodyImages(client, project_id, contents.map((c) => c.body));
    contents.forEach((c, i) => (c.body = images.bodies[i]));

    const data = await client.graphql<SavePostResult>(
      `mutation CreatePost(
         $project_id: ID!
         $contents: [PostContentInput!]!
         $is_draft: Boolean
         $is_pinned: Boolean
         $labels: [ID!]
         $visible_at: Date
         $expire_at: Date
         $flags: [String!]
         $type: String
         $segment_filters: JSONObject
         $image_id: ID
         $kb_article_ids: [ID!]
       ) {
         savePost(
           project_id: $project_id
           contents: $contents
           is_draft: $is_draft
           is_pinned: $is_pinned
           labels: $labels
           visible_at: $visible_at
           expire_at: $expire_at
           flags: $flags
           type: $type
           segment_filters: $segment_filters
           image_id: $image_id
           kb_article_ids: $kb_article_ids
         ) {
           ${SAVE_POST_FIELDS}
         }
       }`,
      {
        project_id,
        contents,
        is_draft: draft,
        labels,
        visible_at,
        type,
        segment_filters: resolveTargetingInput(args),
        image_id,
        is_pinned: args.pin,
        expire_at: args.expire_at ?? undefined,
        flags: args.boosters ? withBoosters([], args.boosters) : undefined,
        kb_article_ids: args.kb_article_ids,
      }
    );

    const { edit_url, ...post } = postResult(data.savePost);
    return {
      created: true,
      post,
      edit_url,
      locales: contents.map((c) => c.locale_id),
      ...(images.images_not_copied.length ? { images_not_copied: images.images_not_copied } : {}),
      note: [
        draft ? "Saved as DRAFT. Review and publish it from the Announcekit UI (edit_url)." : "Published.",
        imagesNote(images.images_not_copied, edit_url),
      ]
        .filter(Boolean)
        .join(" "),
    };
  },
});
