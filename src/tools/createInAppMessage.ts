/**
 * create_in_app_message — Creates an in-app message (banner, pop-up or modal) as a draft, the way the dashboard's editor
 * does: the post with its kind flag, then the settings row with the editor's default appearance.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ApiError } from "../core/errors.js";
import { fetchProjectLocales } from "./projectLocales.js";
import { editUrlOf, SAVE_POST_MUTATION, type SavePostResult } from "./postCommon.js";
import { resolveTargetingInput } from "./widgetTargeting.js";
import { checkDate } from "./publishSummary.js";
import { checkTexts, inAppOutlook, KIND_NAMES, KINDS, messageInputs, saveSettings, settingsResult } from "./boosterPost.js";

const iso = (value: string) => new Date(value).toISOString();

export default defineTool({
  name: "create_in_app_message",
  title: "Create In-app Message",
  description:
    "Creates an in-app message as a DRAFT: a banner (top bar), a pop-up or a modal shown by the widget. " +
    "Appearance (colours, position, delays) gets the dashboard's defaults and is changed in the dashboard. " +
    "Title limit: 120 characters for a banner or modal, 40 for a pop-up; a pop-up's or modal's text up to 400. " +
    "The answer says who will see it and which live message of the same kind it will replace: one message per " +
    "kind shows at a time, the newest. Going live is a separate step (publish_post / schedule_post) taken only " +
    "when the user asks. Default language only. Needs the In-app Notifications product.",
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID (from list_projects)"),
    kind: z
      .enum(KIND_NAMES)
      .describe(
        "banner (a bar at the top), popup (a small card in a corner) or modal (a large dialog in the middle of the " +
          "page, over a dimmed backdrop)",
      ),
    title: z.string().describe("The text people see first"),
    body: z.string().optional().describe("The message text, HTML supported. A banner shows only its title."),
    ...messageInputs,
    expires_at: z.string().optional().describe("When it stops showing (ISO datetime or YYYY-MM-DD, UTC). Omit: no end."),
  },
  handler: async (args, { client }) => {
    const { project_id, kind } = args;
    const body = args.body ?? "";
    checkTexts(kind, args.title, body, args.link_url);
    checkDate(args.starts_at, "starts_at");
    checkDate(args.expires_at, "expires_at");

    const { defaultLocale } = await fetchProjectLocales(client, project_id);
    const title = args.title.trim();
    const saved = (
      await client.graphql<SavePostResult>(SAVE_POST_MUTATION, {
        project_id,
        type: "notification",
        flags: [KINDS[kind].flag],
        contents: [{ locale_id: defaultLocale, title, body, name: args.name?.trim() || title }],
        is_draft: true,
        visible_at: iso(args.starts_at ?? new Date().toISOString()),
        expire_at: args.expires_at ? iso(args.expires_at) : undefined,
        segment_filters: resolveTargetingInput(args),
      })
    ).savePost;

    let settings;
    try {
      settings = await saveSettings(client, project_id, saved.id, kind, null, { link_url: args.link_url, show: args.show });
    } catch (e) {
      throw new ApiError(
        `The ${KINDS[kind].label} was created as draft post ${saved.id}, but its settings were not saved: ` +
          `${(e instanceof Error ? e.message : String(e)).replace(/\.?$/, ".")} Do not create it again: run update_in_app_message with ` +
          `post_id ${saved.id} to save them.`,
      );
    }

    const segment_filters = resolveTargetingInput(args);
    return {
      created: true,
      message: {
        id: saved.id,
        kind,
        title,
        status: saved.status,
        is_draft: saved.is_draft,
        expires_at: saved.expire_at,
        edit_url: editUrlOf(saved),
      },
      settings: settingsResult(kind, settings),
      ...(await inAppOutlook(client, project_id, saved.id, kind, segment_filters ?? null)),
      note:
        "Saved as a DRAFT. Before it goes live, tell the user who sees it (audience) and what it replaces; " +
        "publish_post starts it now, schedule_post at a set time.",
    };
  },
});
