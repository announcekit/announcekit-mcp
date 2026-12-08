/**
 * get_external_user — One person of the audience: who they are, their field
 * values, whether they follow by email, the saved segments they match and a
 * summary of what they did (reactions, comments, NPS, requests, tours).
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";

interface PersonResult {
  externalUser: {
    id: string;
    name: string | null;
    email: string | null;
    created_at: string;
    seen_at: string;
    fields: Record<string, unknown>;
    is_anon: boolean;
    is_following: boolean;
    is_email_verified: boolean;
    is_imported: boolean;
  } | null;
  externalUserSegments: Array<{ title: string; matches: boolean }>;
  externalUserSummary: Record<string, unknown>;
}

export default defineTool({
  name: "get_external_user",
  title: "Get Person",
  description:
    "Gets one person of the project's audience by user id (the `id` from list_external_users): name, email, " +
    "first and last seen, whether they follow by email, their field values, the saved segments they match, and " +
    "their recent activity (reactions, comments, NPS answers, feature requests, tours; up to 50 of each).",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    id: z.string().describe("The person's user id, as list_external_users returns it"),
  },
  handler: async ({ project_id, id }, { client }) => {
    // Not the `engagement` sub-field: it costs six queries and an analytics call per person.
    const data = await client.graphql<PersonResult>(
      `query GetPerson($project_id: ID!, $id: ID!) {
         externalUser(project_id: $project_id, external_user_id: $id) {
           id name email created_at seen_at fields is_anon is_following is_email_verified is_imported
         }
         externalUserSegments(project_id: $project_id, external_user_id: $id) { title matches }
         externalUserSummary(project_id: $project_id, external_user_id: $id) {
           reactions { reaction count }
           comments
           nps { post_id survey score comment created_at }
           requests { id title role at }
           tours { id title status started_at completed_at skipped_at goal_reached_at }
         }
       }`,
      { project_id, id },
    );
    const person = data.externalUser;
    if (!person) throw new ValidationError("No person with this id was found in the project. Use an id from list_external_users.");

    const { is_following, is_email_verified, is_imported, ...rest } = person;
    // The API counts a follower as an email recipient once the address is confirmed or the person was imported.
    const confirmed = is_email_verified || is_imported;
    return {
      ...rest,
      follows_changelog: is_following,
      follows_by_email: is_following && confirmed && !!person.email,
      ...(is_following && !confirmed && person.email ? { email_pending_confirmation: true } : {}),
      segments: data.externalUserSegments.filter((s) => s.matches).map((s) => s.title),
      activity: data.externalUserSummary,
    };
  },
});
