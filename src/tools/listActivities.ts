/**
 * list_activities — Lists recent activity events (feedback, votes, subscriptions,
 * emails) for a project or a single post, optionally by date range, type or person.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { dateRange, dayInput, hasMore, limitInput } from "./listCommon.js";

// The activity types the app's `type` argument accepts, minus "open-widget" and
// "view-feed": widget opens and portal views are not offered here.
const ACTIVITY_TYPES = [
  "new-feedback",
  "new-reaction",
  "new-subscription",
  "new-unsubscription",
  "new-slack-subscription",
  "new-slack-unsubscription",
  "mail-read",
  "mail-link-click",
  "mail-bounce",
  "new-feature-request",
  "new-feature-request-comment",
  "new-feature-request-upvote",
  "new-feature-request-downvote",
] as const;

interface Result {
  activities: {
    page: number;
    pages: number;
    count: number;
    items: Array<{
      id: string;
      type: string;
      created_at: string;
      post_id: string | null;
      external_user: { name: string | null; email: string | null } | null;
    }>;
  };
}

export default defineTool({
  name: "list_activities",
  title: "List Activities",
  description:
    "Lists activity events (feedback, reactions, votes, feature requests, subscriptions, emails) for a project, " +
    "newest first, optionally for one post, one person, chosen types or a date range. Widget opens and portal " +
    "views are not part of this list: for who opened the widget or visited the portal use list_opens; view " +
    "numbers come from get_overview and get_post_stats. For 'what happened since X' pass " +
    "`since` (and `limit: 50`) instead of paging through everything. pages and count are lower bounds; " +
    "has_more says whether another page follows.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    post_id: z.string().optional().describe("Limit to one post (optional)"),
    page: z.number().int().min(0).optional().describe("Page number, starting at 0"),
    limit: limitInput,
    types: z.array(z.enum(ACTIVITY_TYPES)).optional().describe("Only these activity types (optional, default all listed)"),
    since: dayInput("Only activities on or after this day (optional)."),
    until: dayInput("Only activities on or before this day, inclusive (optional, default today)."),
    person_id: z.string().optional().describe("Only this person's activities: the external user id (optional)"),
    search: z
      .string()
      .optional()
      .describe("Search post / request titles, feedback text, person name or email (optional)."),
  },
  handler: async ({ project_id, post_id, page, limit, types, since, until, person_id, search }, { client }) => {
    const date_range = dateRange(since, until);
    // Always send a type list: an empty one would let the app return widget opens and portal views too.
    const type = types && types.length > 0 ? types : [...ACTIVITY_TYPES];
    const data = await client.graphql<Result>(
      `query ListActivities($project_id:ID!,$post_id:ID,$page:Int,$itemsPerPage:Int,$type:[String!],
                            $date_range:DateRange,$external_user_id:ID,$search:String){
         activities(project_id:$project_id,post_id:$post_id,page:$page,itemsPerPage:$itemsPerPage,type:$type,
                    date_range:$date_range,external_user_id:$external_user_id,search:$search){
           page pages count
           items { id type created_at post_id external_user { name email } }
         }
       }`,
      {
        project_id,
        post_id,
        page,
        itemsPerPage: limit ?? 20,
        type,
        date_range,
        external_user_id: person_id,
        search,
      },
    );
    return { ...data.activities, has_more: hasMore(data.activities.page, data.activities.pages) };
  },
});
