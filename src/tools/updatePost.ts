/**
 * update_post — Edits an existing post. Only the fields you pass change; the
 * rest (other locales, labels, dates, draft state) is preserved.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { fetchPostTexts, SAVE_POST_MUTATION, SavePostResult } from "./postCommon.js";
import { resolveTargetingInput } from "./widgetTargeting.js";
import { copyBodyImages, imagesHelp, imagesNote, resolveCover } from "./postImages.js";
import { checkDate, optionInputs, postResult, withBoosters, PLAN_NOTE } from "./publishSummary.js";
import { ValidationError } from "../core/errors.js";
import { fetchProjectLocales, matchEnabledLocale } from "./projectLocales.js";

export default defineTool({
  name: "update_post",
  title: "Update Post",
  description:
    "Edits an existing changelog post (draft or live); in-app messages use update_in_app_message, NPS surveys update_nps_survey. Pass only what you want to change: " +
    "title/body/summary (for one locale), labels, visibility or expiry dates, " +
    "pin, boosters, or which widgets it is limited to. Everything else is " +
    "preserved. Does NOT publish a draft or email subscribers — use publish_post for that. " +
    PLAN_NOTE +
    imagesHelp(true),
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    post_id: z.string().describe("The post ID to edit"),
    title: z.string().optional().describe("New title (for the target locale)"),
    body: z
      .string()
      .optional()
      .describe("New body, HTML supported (for the target locale). Outside <img> images are copied into AnnounceKit."),
    summary: z.string().optional().describe("New short summary (for the target locale)"),
    locale: z
      .string()
      .optional()
      .describe("Locale to apply title/body/summary to; must be enabled on the workspace. Defaults to the project's default locale."),
    labels: z.array(z.string()).optional().describe("Replace labels with these label IDs"),
    kb_article_ids: z
      .array(z.string())
      .optional()
      .describe(
        "Knowledge Base articles linked to the post (ids from list_articles). Replaces the links; [] removes them; " +
          "omit to leave them. Ids that are not articles of this workspace are skipped.",
      ),
    visible_at: z.string().optional().describe("New visibility date (ISO or YYYY-MM-DD)"),
    ...optionInputs,
    is_pinned: z.boolean().optional().describe("Same as pin (kept for older clients); pin wins when both are given."),
    cover_image_url: z
      .string()
      .optional()
      .describe(
        "New cover image: a public image URL (copied into AnnounceKit first) or the link from prepare_image_upload. " +
          'Pass "" to remove the cover; omit to leave it. If it cannot be copied, nothing is saved.',
      ),
    widget_ids: z
      .array(z.string())
      .optional()
      .describe(
        "Limit the post to these widgets (ids from list_widgets). Pass an empty " +
          "array to remove the limit so it appears in every widget. Omit to leave " +
          "the current targeting alone.",
      ),
    segment_filters: z
      .string()
      .optional()
      .describe(
        'Advanced: replace the whole audience rule, as JSON of the form ' +
          '\'{"filter":["equal","$widget","12"]}\'. Takes precedence over widget_ids. ' +
          'Pass "null" to clear it.',
      ),
  },
  handler: async (args, { client }) => {
    checkDate(args.expire_at, "expire_at");
    const stored = await client.graphql<{ post: { type: string | null; flags: string[] } }>(
      `query GetPostKind($project_id: ID!, $post_id: ID!) { post(project_id: $project_id, post_id: $post_id) { type flags } }`,
      { project_id: args.project_id, post_id: args.post_id },
    );
    // A save here could drop an in-app message's kind flag, so the widget stops showing it.
    if (stored.post.type === "notification") {
      throw new ValidationError(`Post ${args.post_id} is an in-app message: change it with update_in_app_message.`);
    }
    if (stored.post.type === "nps") {
      throw new ValidationError(`Post ${args.post_id} is an NPS survey: change it with update_nps_survey.`);
    }
    const editsText = args.title !== undefined || args.body !== undefined || args.summary !== undefined;
    // Without a locale, text edits go to the default-language version. A locale must be enabled
    // on the workspace (as update_post_locale checks); the project's own id is used.
    const pl = editsText || args.locale ? await fetchProjectLocales(client, args.project_id) : undefined;
    const localeId = args.locale ? matchEnabledLocale(pl!, args.locale) : pl?.defaultLocale;
    // A content needs both title and body: read the stored one only when the caller changes just one of them.
    const current =
      editsText && (args.title === undefined || args.body === undefined)
        ? (await fetchPostTexts(client, args.project_id, args.post_id)).find((c) => c.locale_id === localeId)
        : undefined;
    if (editsText && !current && (args.title === undefined || args.body === undefined)) {
      throw new Error(`Post has no '${localeId}' content yet — provide both title and body to create it.`);
    }

    // The cover before the body images: it blocks the save, so nothing else is copied when it fails.
    const image_id =
      args.cover_image_url !== undefined ? await resolveCover(client, args.project_id, args.cover_image_url) : undefined;
    // Partial save: only what is set here changes; other languages, the summary, boosters, labels,
    // targeting, dates and the draft state stay as stored.
    const vars: Record<string, unknown> = {
      project_id: args.project_id,
      post_id: args.post_id,
      partial: true,
    };

    let images: Awaited<ReturnType<typeof copyBodyImages>> | undefined;
    if (editsText) {
      if (args.body !== undefined) images = await copyBodyImages(client, args.project_id, [args.body]);
      vars.contents = [
        {
          locale_id: localeId,
          title: args.title ?? current!.title,
          body: images?.bodies[0] ?? current!.body,
          ...(args.summary !== undefined ? { summary: args.summary } : {}),
        },
      ];
    }

    if (args.labels !== undefined) vars.labels = args.labels;
    if (args.kb_article_ids !== undefined) vars.kb_article_ids = args.kb_article_ids;
    if (args.visible_at !== undefined) vars.visible_at = args.visible_at;
    if (args.expire_at !== undefined) vars.expire_at = args.expire_at;
    const pin = args.pin ?? args.is_pinned;
    if (pin !== undefined) vars.is_pinned = pin;
    // Sending flags replaces them all: keep the stored ones that are not boosters.
    if (args.boosters !== undefined) vars.flags = withBoosters(stored.post.flags, args.boosters);
    if (image_id !== undefined) vars.image_id = image_id;

    const targeting = resolveTargetingInput(args);
    if (targeting !== undefined) vars.segment_filters = targeting;

    const data = await client.graphql<SavePostResult>(SAVE_POST_MUTATION, vars);
    const { edit_url, ...saved } = postResult(data.savePost);
    const notCopied = images?.images_not_copied ?? [];
    return {
      updated: true,
      post: saved,
      edit_url,
      ...(notCopied.length ? { images_not_copied: notCopied, note: imagesNote(notCopied, edit_url) } : {}),
    };
  },
});
