/**
 * update_nps_survey — Changes an NPS survey. Only what is sent changes: the post with a partial save (boost-nps
 * kept), the settings row read and sent back whole with the change, so appearance stays as stored.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ApiError, ValidationError } from "../core/errors.js";
import { editUrlOf, SAVE_POST_MUTATION, type SavePostResult } from "./postCommon.js";
import { resolveTargetingInput } from "./widgetTargeting.js";
import { checkDate } from "./publishSummary.js";
import {
  checkSurveyTexts,
  NPS_FLAG,
  readSurveySettings,
  refuseWithoutNps,
  saveSurveySettings,
  surveyInputs,
  surveyName,
  surveyOutlook,
  surveySettingsResult,
} from "./boosterPost.js";

interface StoredPost {
  id: string;
  type: string | null;
  status: string | null;
  is_draft: boolean;
  is_paused: boolean | null;
  flags: string[];
  segment_filters: string | null;
  edit_url: string;
  contents: Array<{ locale_id: string; title: string; body: string; name: string | null }>;
}

const iso = (value: string) => new Date(value).toISOString();

export default defineTool({
  name: "update_nps_survey",
  title: "Update NPS Survey",
  description:
    "Changes an NPS survey. Pass only what changes; the rest, appearance included, stays as stored. paused: true " +
    "stops a live survey (it becomes a paused draft); paused: false on a paused survey lifts the pause and leaves a " +
    "draft, which publish_post takes live. A live or scheduled survey also needs the Publish & send permission, and " +
    "changes to it show at once. Never publishes.",
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    post_id: z.string().describe("The survey's post ID (list_posts with type nps)"),
    question: z.string().optional().describe("New question, up to 150 characters"),
    ...surveyInputs,
    expires_at: z
      .string()
      .nullable()
      .optional()
      .describe("New end (ISO datetime or YYYY-MM-DD, UTC). null removes the end; omit to keep."),
    paused: z
      .boolean()
      .optional()
      .describe("true pauses it; false lifts the pause of a paused survey and leaves it a draft (publish_post takes it live)."),
  },
  handler: async (args, { client }) => {
    const { project_id, post_id } = args;
    checkDate(args.starts_at, "starts_at");
    checkDate(args.expires_at, "expires_at");
    checkSurveyTexts(args.question, args.follow_up_question, args.name);

    const read = await client.graphql<{ post: StoredPost; project: { locale: string }; apiAccess: { products: string[] } }>(
      `query SurveyPost($project_id: ID!, $post_id: ID!) {
         post(project_id: $project_id, post_id: $post_id) {
           id type status is_draft is_paused flags segment_filters edit_url contents { locale_id title body name }
         }
         project(project_id: $project_id) { locale }
         apiAccess(project_id: $project_id) { products }
       }`,
      { project_id, post_id },
    );
    const p = read.post;
    if (p.type !== "nps") {
      throw new ValidationError(
        p.type === "notification"
          ? `Post ${post_id} is an in-app message, not an NPS survey. Edit it with update_in_app_message.`
          : `Post ${post_id} is a changelog post, not an NPS survey. Edit it with update_post.`,
      );
    }
    if (args.paused === false) refuseWithoutNps(read.apiAccess.products);

    const current = p.contents.find((c) => c.locale_id === read.project.locale);
    const vars: Record<string, unknown> = { project_id, post_id, partial: true };
    if (args.question !== undefined || args.name !== undefined) {
      if (!current && args.question === undefined) {
        throw new ValidationError(`The survey has no '${read.project.locale}' question yet: give the question.`);
      }
      const title = args.question?.trim() ?? current!.title;
      vars.contents = [
        { locale_id: read.project.locale, title, body: current?.body ?? "", name: surveyName(args.name || current?.name, title) },
      ];
    }
    if (args.starts_at !== undefined) vars.visible_at = iso(args.starts_at);
    if (args.expires_at !== undefined) vars.expire_at = args.expires_at === null ? null : iso(args.expires_at);
    const targeting = resolveTargetingInput(args);
    if (targeting !== undefined) vars.segment_filters = targeting;
    // The dashboard's Pause sets draft and paused together. Lifting a pause leaves a draft, also on a survey the app
    // paused without making it a draft (lost NPS, the trial's answer limit); a survey that is not paused is left as it is.
    if (args.paused === true) Object.assign(vars, { is_draft: true, is_paused: true });
    if (args.paused === false && p.is_paused) Object.assign(vars, { is_draft: true, is_paused: false });

    let saved: SavePostResult["savePost"] | null = null;
    if (Object.keys(vars).length > 3) {
      vars.flags = [...p.flags.filter((f) => f !== NPS_FLAG), NPS_FLAG];
      saved = (await client.graphql<SavePostResult>(SAVE_POST_MUTATION, vars)).savePost;
    }

    let settings = await readSurveySettings(client, project_id, post_id);
    // A survey without a settings row (a failed create) gets one with the defaults.
    const writesSettings =
      !settings ||
      args.show !== undefined ||
      args.ask_reason !== undefined ||
      args.follow_up_question !== undefined ||
      args.identified_only !== undefined;
    if (writesSettings) {
      try {
        settings = await saveSurveySettings(client, project_id, post_id, settings, args);
      } catch (e) {
        if (!saved) throw e;
        throw new ApiError(
          `The survey's question and dates were saved, but its settings were not: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }

    const status = String(saved?.status ?? p.status).toLowerCase();
    const live = status === "live" || status === "scheduled";
    return {
      updated: !!saved || writesSettings,
      survey: {
        id: p.id,
        status,
        ...(saved ? { is_draft: saved.is_draft, paused: !!saved.is_paused, expires_at: saved.expire_at } : {}),
        edit_url: editUrlOf(p),
      },
      settings: surveySettingsResult(args.question?.trim() ?? current?.title ?? null, settings),
      ...(live
        ? { note: status === "live" ? "It is live: the change shows to visitors at once." : "It is scheduled: the change applies when it goes live." }
        : {
            ...(await surveyOutlook(client, project_id, post_id, targeting ?? p.segment_filters, !!settings?.identified_only)),
            note:
              args.paused === false && p.is_paused
                ? "The pause is lifted and it is a draft: publish_post takes it live, after telling the user who sees it and what it replaces."
                : `It is not live (${status}). Before publishing, tell the user who sees it and what it replaces.`,
          }),
    };
  },
});
