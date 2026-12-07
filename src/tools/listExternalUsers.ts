/**
 * list_external_users — Lists the project's audience (end users who saw or
 * interacted with announcements), optionally only people seen or created since a day.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { dayInput, daysAgo, hasMore, limitInput, parseDay } from "./listCommon.js";

interface ExternalUsersResult {
  // externalUserCount returns AudienceCount: an exact count, or an approximate
  // one flagged `capped: true` on very large projects (see ANN-1413).
  externalUserCount: { count: number | null; capped: boolean; window_days: number | null };
  externalUsers: {
    page: number;
    pages: number;
    items: Array<{
      id: string;
      name: string | null;
      email: string | null;
      seen_at: string;
      created_at: string;
      is_following: boolean;
      is_anon: boolean;
    } | null>;
  };
}

export default defineTool({
  name: "list_external_users",
  title: "List Audience",
  description:
    "Lists the project's audience: end users who viewed or interacted with " +
    "announcements, with name/email (when known), last-seen date, and whether " +
    "they follow the changelog. Newest seen first. For 'who is new / active since X' pass " +
    "`created_since` / `seen_since` instead of paging through everything.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    page: z.number().int().min(0).optional().describe("Page number, starting at 0"),
    limit: limitInput,
    seen_since: dayInput("Only people last seen on or after this day (optional)."),
    created_since: dayInput("Only people first seen (created) on or after this day (optional)."),
  },
  handler: async ({ project_id, page, limit, seen_since, created_since }, { client }) => {
    // The audience filter compares dates as "N days ago"; send the days back to UTC midnight of each day.
    const rules: string[][] = [];
    if (seen_since !== undefined) rules.push(["lesser", "seen_at", daysAgo(parseDay(seen_since, "seen_since"))]);
    if (created_since !== undefined) rules.push(["lesser", "created_at", daysAgo(parseDay(created_since, "created_since"))]);
    const filters = rules.length === 0 ? undefined : JSON.stringify(rules.length === 1 ? rules[0] : ["and", ...rules]);

    const data = await client.graphql<ExternalUsersResult>(
      `query ListAudience($project_id: ID!, $page: Int, $itemsPerPage: Int, $filters: JSONObject) {
         externalUserCount(project_id: $project_id, filters: $filters) {
           count
           capped
           window_days
         }
         externalUsers(project_id: $project_id, page: $page, itemsPerPage: $itemsPerPage, filters: $filters) {
           page
           pages
           items {
             id
             name
             email
             seen_at
             created_at
             is_following
             is_anon
           }
         }
       }`,
      { project_id, page, itemsPerPage: limit ?? 20, filters },
    );
    const { window_days } = data.externalUserCount;
    return {
      total: data.externalUserCount.count,
      // On very large projects the count is approximate (capped); surface that.
      total_is_approximate: data.externalUserCount.capped,
      // A large audience is filtered over people seen in the last N days only.
      ...(window_days ? { window_days } : {}),
      ...data.externalUsers,
      has_more: hasMore(data.externalUsers.page, data.externalUsers.pages),
    };
  },
});
