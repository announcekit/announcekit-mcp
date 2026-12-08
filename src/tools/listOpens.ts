/**
 * list_opens — Widget opens and portal visits of signed-in people, newest
 * first, as the dashboard's Activity page lists them (the app's activityOpens).
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ANALYTICS_KEPT_DAYS, analyticsError, analyticsRange, dayInput, hasMore } from "./listCommon.js";

// The app stops at page 50 (the analytics service's offset ends at 1000 rows).
const LAST_PAGE = 50;

interface Result {
  activityOpens: {
    page: number;
    pages: number;
    count: number;
    items: Array<{
      type: string;
      created_at: string;
      external_user_id: string | null;
      external_user: { name: string | null; email: string | null } | null;
    }>;
  };
}

export default defineTool({
  name: "list_opens",
  title: "List Widget Opens and Portal Visits",
  description:
    "Lists who opened the widget (open-widget) or visited the portal / changelog page (view-feed), newest " +
    "first, 20 a page, optionally for one person, by name or email search, or in a date range. Signed-in people " +
    "only (anonymous visitors are not listed), bots left out, at most 13 months back. pages and count are lower " +
    "bounds; has_more says whether another page follows. Page numbers stop at 50.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    person_id: z.string().optional().describe("Only this person's opens: the external user id (optional)"),
    types: z
      .array(z.enum(["open-widget", "view-feed"]))
      .optional()
      .describe("open-widget (widget opens) and/or view-feed (portal visits); both when left out"),
    search: z.string().optional().describe("Only people whose name or email contains this (optional)"),
    since: dayInput("Only opens on or after this day (optional, at most 13 months back)."),
    until: dayInput("Only opens on or before this day, inclusive (optional, default today)."),
    page: z.number().int().min(0).max(LAST_PAGE).optional().describe("Page number, 0-50"),
  },
  handler: async ({ project_id, person_id, types, search, since, until, page }, { client }) => {
    // Without dates the app lists everything the analytics service keeps.
    const date_range =
      since === undefined && until === undefined ? undefined : analyticsRange(since, until, ANALYTICS_KEPT_DAYS + 1);
    let data: Result;
    try {
      data = await client.graphql<Result>(
        `query ListOpens($project_id: ID!, $external_user_id: ID, $page: Int, $type: [String!], $search: String,
                         $date_range: DateRange) {
           activityOpens(project_id: $project_id, external_user_id: $external_user_id, page: $page, type: $type,
                         search: $search, date_range: $date_range) {
             page pages count
             items { type created_at external_user_id external_user { name email } }
           }
         }`,
        { project_id, external_user_id: person_id, page, type: types, search, date_range }
      );
    } catch (err) {
      throw analyticsError(err);
    }
    const opens = data.activityOpens;
    return { ...opens, has_more: hasMore(opens.page, opens.pages) };
  },
});
