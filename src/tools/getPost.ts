/**
 * get_post — Reads a single post in full detail (all locales, labels, dates).
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { summarizeTargeting, widgetNames } from "./widgetTargeting.js";
import { boostersOf, draftSummary } from "./publishSummary.js";
import {
  inAppOutlook,
  kindOf,
  MODAL_REFUSAL,
  readSettings,
  readSurveySettings,
  settingsResult,
  surveyOutlook,
  surveySettingsResult,
} from "./boosterPost.js";
import { editUrlOf } from "./postCommon.js";
import { pickLocale } from "./kbCommon.js";

interface PostResult {
  project: { locale: string };
  post: {
    id: string;
    type: string | null;
    status: string | null;
    is_draft: boolean;
    is_paused: boolean | null;
    is_pinned: boolean;
    is_pushed: boolean;
    is_archived: boolean | null;
    flags: string[];
    created_at: string;
    visible_at: string;
    expire_at: string | null;
    external_url: string | null;
    edit_url: string;
    image: { src: string } | null;
    segment_filters: string | null;
    labels: Array<{ label: { id: string; name: string } }>;
    kb_articles: Array<{ id: string; contents: Array<{ locale_id: string; title: string }> }>;
    contents: Array<{
      locale_id: string;
      title: string;
      body: string;
      summary: string | null;
      url: string;
    }>;
  };
}

export default defineTool({
  name: "get_post",
  title: "Get Post",
  description:
    "Reads a single post in full detail: status, dates, labels, which widgets it " +
    "is limited to, the cover image, the title/body for every locale, and edit_url " +
    "(the post's editor in the dashboard), its email switch and boosters, and the linked Knowledge Base articles (kb_articles). For a draft, publish_summary says " +
    "what publishing it with its stored options would do. Use before editing, translating, or reviewing a post. " +
    "type is post, notification (an in-app message: settings gives its kind, show and link, and a draft's in_app " +
    "who sees it and what it replaces) or nps (a survey: settings gives its question, follow-up and show, and a " +
    "draft's survey who sees it and what it replaces).",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    post_id: z.string().describe("The post ID (from list_posts)"),
  },
  handler: async ({ project_id, post_id }, { client }) => {
    const data = await client.graphql<PostResult>(
      `query GetPost($project_id: ID!, $post_id: ID!) {
         project(project_id: $project_id) { locale }
         post(project_id: $project_id, post_id: $post_id) {
           id
           type
           status
           is_draft
           is_paused
           is_pinned
           is_pushed
           is_archived
           flags
           created_at
           visible_at
           expire_at
           external_url
           edit_url
           image { src(size: "original") }
           segment_filters
           labels { label { id name } }
           kb_articles { id contents { locale_id title } }
           contents { locale_id title body summary url }
         }
       }`,
      { project_id, post_id },
    );
    const { segment_filters, image, flags, is_pushed, is_paused, kb_articles, ...p } = data.post;
    const widgets = await widgetNames(client, project_id, [segment_filters]);
    const kind = p.type === "notification" ? kindOf(flags) : null;
    const surveyBlock = async () => {
      const s = await readSurveySettings(client, project_id, post_id);
      return {
        settings:
          surveySettingsResult(pickLocale(p.contents, data.project.locale)?.title ?? null, s) ??
          "No settings saved: it was made without the NPS editor. update_nps_survey saves the defaults.",
        ...(p.is_draft ? { survey: await surveyOutlook(client, project_id, post_id, segment_filters, !!s?.identified_only) } : {}),
      };
    };
    const inApp =
      p.type === "notification"
        ? {
            settings:
              settingsResult(kind, await readSettings(client, project_id, post_id)) ??
              "No settings saved: it was made without the in-app editor. update_in_app_message saves the defaults.",
            ...(!p.is_draft || !kind
              ? {}
              : kind === "modal"
                ? { in_app: { note: MODAL_REFUSAL } }
                : { in_app: await inAppOutlook(client, project_id, post_id, kind, segment_filters) }),
          }
        : p.type === "nps"
          ? await surveyBlock()
          : {};
    return {
      ...p,
      type: p.type ?? "post",
      edit_url: editUrlOf(p),
      paused: !!is_paused,
      email_subscribers: is_pushed,
      boosters: boostersOf(flags),
      ...inApp,
      ...(image ? { cover_image: image.src } : {}),
      labels: p.labels.map((l) => l.label),
      ...(kb_articles.length
        ? {
            kb_articles: kb_articles.map((a) => ({
              id: String(a.id),
              title: pickLocale(a.contents, data.project.locale)?.title ?? "",
            })),
          }
        : {}),
      targeting: summarizeTargeting(segment_filters, widgets),
      // A Modal cannot be published, so there is no publish to sum up.
      ...(p.is_draft && kind !== "modal" ? { publish_summary: await draftSummary(client, project_id, post_id) } : {}),
    };
  },
});
