/**
 * get_nps — The NPS result for one survey or all of them, for a date range or all time: the score, the three counts
 * and percentages, and per day the score and answers. Reads calculateNps (Analytics read), the call the dashboard's
 * NPS page makes, with its date range, so the numbers match that page.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { dateRange, dayInput } from "./listCommon.js";

interface NpsStat {
  nps_score: number;
  promoters_percentage: number;
  detractor_percentage: number;
  passive_percentage: number;
  promoters_count: number;
  detractor_count: number;
  passive_count: number;
  npsStatPeriodically: Array<{
    date: string;
    nps_score: number | null;
    responses_count: number | null;
    promoters_count: number | null;
    detractor_count: number | null;
  } | null>;
}

/** since/until as the dashboard's NPS page sends them: from the start of the first day to the end of the last. */
export function npsDateRange(since?: string, until?: string) {
  const range = dateRange(since, until);
  return range && { start_date: `${range.start_date}T00:00:00.000Z`, end_date: `${range.end_date}T23:59:59.999Z` };
}

export default defineTool({
  name: "get_nps",
  title: "Get NPS Results",
  description:
    "Returns the NPS result of one survey (post_id) or of all surveys, for since/until (whole days in UTC, as the " +
    "dashboard's NPS page) or all time: the score (-100 to 100), how many promoters, passives and detractors " +
    "answered and their percentages, and with a date range the score and answers per day. With no answers it says " +
    "so and gives no score. The answers themselves: list_nps_answers.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    post_id: z.string().optional().describe("The survey's post ID (list_posts with type nps). Omit: all surveys."),
    since: dayInput("Only answers on or after this day (optional)."),
    until: dayInput("Only answers on or before this day, inclusive (optional, default today)."),
  },
  handler: async ({ project_id, post_id, since, until }, { client }) => {
    const date_range = npsDateRange(since, until);
    // calculateNps changes nothing; the app declares it a mutation (the dashboard calls it as one).
    const { calculateNps: s } = await client.graphql<{ calculateNps: NpsStat }>(
      `mutation GetNps($project_id: ID!, $post_id: ID, $date_range: DateRange) {
         calculateNps(project_id: $project_id, post_id: $post_id, date_range: $date_range) {
           nps_score
           promoters_percentage
           detractor_percentage
           passive_percentage
           promoters_count
           detractor_count
           passive_count
           npsStatPeriodically { date nps_score responses_count promoters_count detractor_count }
         }
       }`,
      { project_id, post_id, date_range },
    );

    const period = date_range ? { since: date_range.start_date.slice(0, 10), until: date_range.end_date.slice(0, 10) } : "all time";
    const answers = s.promoters_count + s.passive_count + s.detractor_count;
    // The app answers zeros when nobody answered: a score of 0 would read as a result.
    if (!answers) {
      return { post_id: post_id ?? "all surveys", period, has_answers: false, note: "No answers in this period, so there is no score." };
    }
    return {
      post_id: post_id ?? "all surveys",
      period,
      has_answers: true,
      nps_score: s.nps_score,
      answers,
      counts: { promoters: s.promoters_count, passives: s.passive_count, detractors: s.detractor_count },
      percentages: { promoters: s.promoters_percentage, passives: s.passive_percentage, detractors: s.detractor_percentage },
      ...(date_range
        ? {
            per_day: s.npsStatPeriodically.filter(Boolean).map((d) => ({
              day: String(d!.date).slice(0, 10),
              nps_score: d!.nps_score,
              answers: d!.responses_count,
              promoters: d!.promoters_count,
              detractors: d!.detractor_count,
            })),
          }
        : {}),
    };
  },
});
