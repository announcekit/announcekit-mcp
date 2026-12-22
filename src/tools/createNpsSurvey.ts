/**
 * create_nps_survey — Creates an NPS survey as a draft, the way the dashboard's NPS editor does: the post (type nps,
 * flag boost-nps, the question as its title), then the settings row with the editor's default appearance.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ApiError } from "../core/errors.js";
import { fetchProjectLocales } from "./projectLocales.js";
import { editUrlOf, SAVE_POST_MUTATION, type SavePostResult } from "./postCommon.js";
import { resolveTargetingInput } from "./widgetTargeting.js";
import { checkDate } from "./publishSummary.js";
import {
  checkSurveyTexts,
  DEFAULT_QUESTION,
  NPS_FLAG,
  saveSurveySettings,
  surveyInputs,
  surveyName,
  surveyOutlook,
  surveySettingsResult,
} from "./boosterPost.js";

const iso = (value: string) => new Date(value).toISOString();

export default defineTool({
  name: "create_nps_survey",
  title: "Create NPS Survey",
  description:
    "Creates an NPS survey as a DRAFT: the widget asks people to score from 0 to 10, then (ask_reason) a follow-up " +
    "question. Question and follow-up up to 150 characters, name up to 50. Appearance gets the dashboard's " +
    "defaults and is changed in the dashboard. The answer says who will see it and which live survey it will " +
    "replace: one survey shows at a time, the newest. Going live is a separate step (publish_post / schedule_post) " +
    "taken only when the user asks. Default language only. Needs the NPS product.",
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID (from list_projects)"),
    question: z.string().optional().describe(`The question people score, up to 150 characters. Default "${DEFAULT_QUESTION}"`),
    ...surveyInputs,
    expires_at: z.string().optional().describe("When it stops showing (ISO datetime or YYYY-MM-DD, UTC). Omit: no end."),
  },
  handler: async (args, { client }) => {
    const { project_id } = args;
    const question = (args.question ?? DEFAULT_QUESTION).trim();
    checkSurveyTexts(question, args.follow_up_question, args.name);
    checkDate(args.starts_at, "starts_at");
    checkDate(args.expires_at, "expires_at");

    const { defaultLocale } = await fetchProjectLocales(client, project_id);
    const name = surveyName(args.name, question);
    const segment_filters = resolveTargetingInput(args);
    const saved = (
      await client.graphql<SavePostResult>(SAVE_POST_MUTATION, {
        project_id,
        type: "nps",
        flags: [NPS_FLAG],
        contents: [{ locale_id: defaultLocale, title: question, body: "", name }],
        is_draft: true,
        visible_at: iso(args.starts_at ?? new Date().toISOString()),
        expire_at: args.expires_at ? iso(args.expires_at) : undefined,
        segment_filters,
      })
    ).savePost;

    let settings;
    try {
      settings = await saveSurveySettings(client, project_id, saved.id, null, args);
    } catch (e) {
      throw new ApiError(
        `The NPS survey was created as draft post ${saved.id}, but its settings were not saved: ` +
          `${(e instanceof Error ? e.message : String(e)).replace(/\.?$/, ".")} Do not create it again: run update_nps_survey with ` +
          `post_id ${saved.id} to save them.`,
      );
    }

    return {
      created: true,
      survey: {
        id: saved.id,
        name,
        status: saved.status,
        is_draft: saved.is_draft,
        expires_at: saved.expire_at,
        edit_url: editUrlOf(saved),
      },
      settings: surveySettingsResult(question, settings),
      ...(await surveyOutlook(client, project_id, saved.id, segment_filters ?? null, settings.identified_only)),
      note:
        "Saved as a DRAFT. Before it goes live, tell the user who sees it (audience) and what it replaces; " +
        "publish_post starts it now, schedule_post at a set time.",
    };
  },
});
