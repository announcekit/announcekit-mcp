/**
 * update_in_app_message — Changes an in-app message. Only what is sent changes: the post with a partial save (its
 * kind flag kept), the settings row read and sent back whole with the change, so appearance stays as stored.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ApiError, ValidationError } from "../core/errors.js";
import { editUrlOf, SAVE_POST_MUTATION, type SavePostResult } from "./postCommon.js";
import { resolveTargetingInput } from "./widgetTargeting.js";
import { checkDate } from "./publishSummary.js";
import {
  checkTexts,
  inAppOutlook,
  kindOf,
  messageInputs,
  MODAL_REFUSAL,
  readSettings,
  refuseModal,
  saveSettings,
  settingsResult,
  withKind,
} from "./boosterPost.js";

interface StoredPost {
  id: string;
  type: string | null;
  status: string | null;
  flags: string[];
  segment_filters: string | null;
  edit_url: string;
  contents: Array<{ locale_id: string; title: string; body: string; name: string | null }>;
}

const iso = (value: string) => new Date(value).toISOString();

export default defineTool({
  name: "update_in_app_message",
  title: "Update In-app Message",
  description:
    "Changes an in-app message (banner or pop-up). Pass only what changes; the rest, appearance included, " +
    "stays as stored. The kind cannot be changed. paused: true stops a live message (it becomes a paused draft); " +
    "paused: false lifts the pause and leaves a draft, which publish_post takes live. A live or scheduled message " +
    "also needs the Publish & send permission, and changes to it show at once. Never publishes. An older Modal " +
    "message can be changed or paused, but paused: false is refused: the widget does not show Modal messages.",
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    post_id: z.string().describe("The in-app message's post ID (list_posts with type in_app)"),
    title: z.string().optional().describe("New title"),
    body: z.string().optional().describe("New text, HTML supported"),
    ...messageInputs,
    expires_at: z
      .string()
      .nullable()
      .optional()
      .describe("New end (ISO datetime or YYYY-MM-DD, UTC). null removes the end; omit to keep."),
    paused: z.boolean().optional().describe("true pauses it; false lifts the pause (it stays a draft)."),
  },
  handler: async (args, { client }) => {
    const { project_id, post_id } = args;
    checkDate(args.starts_at, "starts_at");
    checkDate(args.expires_at, "expires_at");

    const read = await client.graphql<{ post: StoredPost; project: { locale: string } }>(
      `query InAppPost($project_id: ID!, $post_id: ID!) {
         post(project_id: $project_id, post_id: $post_id) {
           id type status flags segment_filters edit_url contents { locale_id title body name }
         }
         project(project_id: $project_id) { locale }
       }`,
      { project_id, post_id },
    );
    const p = read.post;
    if (p.type !== "notification") {
      throw new ValidationError(
        p.type === "nps"
          ? `Post ${post_id} is an NPS survey, not an in-app message. Edit it in the AnnounceKit dashboard.`
          : `Post ${post_id} is a changelog post, not an in-app message. Edit it with update_post.`,
      );
    }
    const kind = kindOf(p.flags);
    if (!kind) {
      throw new ValidationError(
        `Post ${post_id} has no kind (banner or pop-up), so the widget does not show it: it was made without ` +
          "the in-app editor. Create a new one with create_in_app_message.",
      );
    }
    if (args.paused === false) refuseModal(p.flags);
    checkTexts(kind, args.title, args.body, args.link_url);

    const vars: Record<string, unknown> = { project_id, post_id, partial: true };
    if (args.title !== undefined || args.body !== undefined || args.name !== undefined) {
      const current = p.contents.find((c) => c.locale_id === read.project.locale);
      if (!current && (args.title === undefined || args.body === undefined)) {
        throw new ValidationError(`The message has no '${read.project.locale}' text yet: give both title and body.`);
      }
      const title = args.title?.trim() ?? current!.title;
      vars.contents = [
        {
          locale_id: read.project.locale,
          title,
          body: args.body ?? current!.body,
          name: args.name?.trim() || current?.name || title,
        },
      ];
    }
    if (args.starts_at !== undefined) vars.visible_at = iso(args.starts_at);
    if (args.expires_at !== undefined) vars.expire_at = args.expires_at === null ? null : iso(args.expires_at);
    const targeting = resolveTargetingInput(args);
    if (targeting !== undefined) vars.segment_filters = targeting;
    // The dashboard's Pause sets draft and paused together; lifting the pause leaves a draft.
    if (args.paused === true) Object.assign(vars, { is_draft: true, is_paused: true });
    if (args.paused === false) vars.is_paused = false;

    let saved: SavePostResult["savePost"] | null = null;
    if (Object.keys(vars).length > 3) {
      vars.flags = withKind(p.flags, kind);
      saved = (await client.graphql<SavePostResult>(SAVE_POST_MUTATION, vars)).savePost;
    }

    let settings = await readSettings(client, project_id, post_id);
    // A message without a settings row (a failed create) gets one with the defaults.
    const writesSettings = !settings || args.link_url !== undefined || args.show !== undefined;
    if (writesSettings) {
      try {
        settings = await saveSettings(client, project_id, post_id, kind, settings, { link_url: args.link_url, show: args.show });
      } catch (e) {
        if (!saved) throw e;
        throw new ApiError(
          `The message's text and dates were saved, but its settings were not: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }

    const status = String(saved?.status ?? p.status).toLowerCase();
    const live = status === "live" || status === "scheduled";
    return {
      updated: !!saved || writesSettings,
      message: {
        id: p.id,
        kind,
        status,
        ...(saved ? { is_draft: saved.is_draft, paused: !!saved.is_paused, expires_at: saved.expire_at } : {}),
        edit_url: editUrlOf(p),
      },
      settings: settingsResult(kind, settings),
      ...(live
        ? { note: status === "live" ? "It is live: the change shows to visitors at once." : "It is scheduled: the change applies when it goes live." }
        : kind === "modal"
          ? { note: MODAL_REFUSAL }
          : {
              ...(await inAppOutlook(client, project_id, post_id, kind, targeting ?? p.segment_filters)),
              note:
                args.paused === false
                  ? "The pause is lifted and it is a draft: publish_post takes it live, after telling the user who sees it and what it replaces."
                  : `It is not live (${status}). Before publishing, tell the user who sees it and what it replaces.`,
            }),
    };
  },
});
