/**
 * list_external_users — Lists the project's audience (end users who saw or
 * interacted with announcements), filtered by search text, a saved segment,
 * field conditions and the days people were seen or created.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ApiError, ValidationError } from "../core/errors.js";
import { dayInput, daysAgo, hasMore, limitInput, parseDay } from "./listCommon.js";
import { conditionNode, conditionSchema, OPERATOR_LIST, profileTree, searchNode, segmentProfiles, titleList } from "./audienceFilter.js";

interface ExternalUsersResult {
  // externalUserCount returns AudienceCount: an exact count, or an approximate
  // one flagged `capped: true` on very large projects (see ANN-1413).
  externalUserCount: { count: number | null; capped: boolean; window_days: number | null } | null;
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
      fields: Record<string, unknown>;
    } | null>;
  };
}

export default defineTool({
  name: "list_external_users",
  title: "List Audience",
  description:
    "Lists the project's audience: end users who viewed or interacted with " +
    "announcements, with name/email (when known), last-seen date, their field values, and whether " +
    "they follow the changelog. Newest seen first. Filters combine (all must hold): `search` (name, email or user id, " +
    "like the dashboard's Audience search), `segment` (a saved segment's title from list_segments), `where` " +
    "(field conditions), `seen_since` / `created_since`. For 'who is new / active since X' pass the dates " +
    "instead of paging through everything. `total` null means the count could not be computed in time, not 0.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    page: z.number().int().min(0).optional().describe("Page number, starting at 0"),
    limit: limitInput,
    search: z.string().optional().describe("Text matched against the person's name, email and user id (optional)."),
    segment: z.string().optional().describe("Only people matching this saved segment, by its title from list_segments (optional)."),
    where: z
      .array(conditionSchema)
      .optional()
      .describe(
        `Conditions that must all hold, each {field, operator, value}. Operators: ${OPERATOR_LIST}. ` +
          "Fields are the names from list_segments (segment_fields) or the built-in ones. Example: " +
          "[{field: 'plan', operator: 'equals', value: 'pro'}, {field: '$country', operator: 'is set'}] (optional)."
      ),
    seen_since: dayInput("Only people last seen on or after this day (optional)."),
    created_since: dayInput("Only people first seen (created) on or after this day (optional)."),
  },
  handler: async ({ project_id, page, limit, search, segment, where, seen_since, created_since }, { client }) => {
    // The audience filter compares dates as "N days ago"; send the days back to UTC midnight of each day.
    const rules: unknown[] = [];
    if (seen_since !== undefined) rules.push(["lesser", "seen_at", daysAgo(parseDay(seen_since, "seen_since"))]);
    if (created_since !== undefined) rules.push(["lesser", "created_at", daysAgo(parseDay(created_since, "created_since"))]);
    (where ?? []).forEach((c, i) => rules.push(conditionNode(c, `where[${i}]`)));
    const text = search === undefined ? null : searchNode(search);
    if (text) rules.push(text);

    if (segment !== undefined) {
      const profiles = await segmentProfiles(client, project_id);
      const profile = profiles.find((p) => p.title === segment);
      if (!profile) throw new ValidationError(`No saved segment is titled "${segment}". ${titleList(profiles)}`);
      // A saved segment is at most a group of groups; its own "and" joins ours, so the tree stays within the API's depth.
      const tree = profileTree(profile);
      if (Array.isArray(tree) && tree[0] === "and") rules.push(...tree.slice(1));
      else if (tree !== null) rules.push(tree);
    }
    const filters = rules.length === 0 ? undefined : JSON.stringify(rules.length === 1 ? rules[0] : ["and", ...rules]);

    let data: ExternalUsersResult;
    try {
      data = await client.graphql<ExternalUsersResult>(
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
               fields
             }
           }
         }`,
        { project_id, page, itemsPerPage: limit ?? 20, filters },
      );
    } catch (err) {
      // A selective text search walks the whole audience; the API stops it. Not retried.
      if (err instanceof ApiError && err.message.includes("AUDIENCE_FILTER_TIMEOUT")) {
        throw new ApiError("The search was too broad for this audience and timed out. Add a filter or a date (seen_since) and try again.");
      }
      throw err;
    }
    const count = data.externalUserCount;
    const limits: string[] = [];
    if (count?.window_days) limits.push(`This audience is very large: the filtered list and total cover only people seen in the last ${count.window_days} days.`);
    if (count?.capped) limits.push(`The total is a lower bound: counting stops at ${count.count}.`);
    return {
      total: count?.count ?? null,
      ...(count?.capped ? { count_capped: true } : {}),
      ...(count?.window_days ? { limited_to_days: count.window_days } : {}),
      ...(limits.length ? { limits: limits.join(" ") } : {}),
      ...data.externalUsers,
      has_more: hasMore(data.externalUsers.page, data.externalUsers.pages),
    };
  },
});
