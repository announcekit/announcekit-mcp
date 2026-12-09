/**
 * list_nps_answers — The answers to an NPS survey (or to all of them): the score, the reason given, who answered
 * and when, 10 a page, newest first, for a date range or all time.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { dayInput, hasMore } from "./listCommon.js";
import { npsDateRange } from "./getNps.js";

interface AnswersResult {
  NpsFeedback: {
    page: number;
    pages: number;
    count: number;
    items: Array<{
      id: string;
      post_id: string | null;
      score: number | null;
      feedback: string | null;
      created_at: string;
      external_user: { id: string; name: string | null; email: string | null } | null;
    } | null>;
  };
}

export default defineTool({
  name: "list_nps_answers",
  title: "List NPS Answers",
  description:
    "Lists the answers to an NPS survey (post_id) or to all surveys: the score (0-10), the reason given, who " +
    "answered and when, 10 a page, newest first. since/until are whole days in UTC, as on the dashboard's NPS " +
    "page. The score and counts for the same period: get_nps.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    post_id: z.string().optional().describe("The survey's post ID (list_posts with type nps). Omit: all surveys."),
    since: dayInput("Only answers on or after this day (optional)."),
    until: dayInput("Only answers on or before this day, inclusive (optional, default today)."),
    page: z.number().int().min(0).optional().describe("Page number, starting at 0 (10 answers a page)"),
  },
  handler: async ({ project_id, post_id, since, until, page }, { client }) => {
    const data = await client.graphql<AnswersResult>(
      `query ListNpsAnswers($project_id: ID!, $post_id: ID, $date_range: DateRange, $page: Int) {
         NpsFeedback(project_id: $project_id, post_id: $post_id, date_range: $date_range, page: $page) {
           page
           pages
           count
           items { id post_id score feedback created_at external_user { id name email } }
         }
       }`,
      { project_id, post_id, date_range: npsDateRange(since, until), page: page ?? 0 },
    );
    const { items, ...paging } = data.NpsFeedback;
    return {
      ...paging,
      has_more: hasMore(paging.page, paging.pages),
      answers: items.filter((a) => a !== null).map((a) => ({
        id: String(a!.id),
        post_id: a!.post_id === null ? null : String(a!.post_id),
        score: a!.score,
        reason: a!.feedback || null,
        person: a!.external_user ? { id: String(a!.external_user.id), name: a!.external_user.name, email: a!.external_user.email } : null,
        answered_at: a!.created_at,
      })),
    };
  },
});
