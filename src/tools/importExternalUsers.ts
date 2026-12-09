/**
 * import_external_users — Adds or updates up to 100 people in the project's
 * audience. Guard rails over the API's import: fields are merged (never the
 * whole set replaced), email subscription is the caller's explicit choice, and
 * every address is checked first, because the API stores an invalid address as
 * empty and that unsubscribes the person.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";

const MAX_PEOPLE = 100;
// The API drops a field value longer than this.
const MAX_VALUE = 1024;
// Kept by the API although they are not project fields; any other "$" name is dropped.
const BUILT_IN_FIELDS = ["$os", "$agent", "$country", "$state", "$url", "$locale", "$page", "$widget"];
// Stricter than the API's own check (it also takes quoted names, IP and dotless domains): what passes here, it stores.
const EMAIL =
  /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

function validEmail(email: string): boolean {
  return EMAIL.test(email) && email.length <= 200 && email.indexOf("@") <= 64;
}

export default defineTool({
  name: "import_external_users",
  title: "Import People",
  description:
    `Adds or updates up to ${MAX_PEOPLE} people in the project's audience in one call, matched by \`id\` (their user id ` +
    "in the user's product). Each person: `id`, `email` (their current address; it replaces the stored one), " +
    "optional `name` (kept when left out) and optional `fields` (only the fields sent are set; the person's other " +
    "fields are kept). `subscribe` is required for the call: true subscribes EVERY person in it to the workspace's " +
    "emails, so use true only for people who agreed to receive email, tell the user how many people will be " +
    "subscribed and wait for a yes. false subscribes nobody and leaves people who already follow as they are. Every " +
    "email address is checked first; if one is invalid nothing is imported. A new field name is added to the " +
    "workspace while it has room for more fields; the answer names fields that could not be saved. Needs user " +
    "tracking on the plan. People are removed only in the dashboard.",
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    people: z
      .array(
        z.object({
          id: z.string().describe("The person's user id (the id the widget identifies them with)"),
          email: z.string().describe("The person's current email address; it replaces the stored one"),
          name: z.string().optional().describe("Full name (optional; the stored name is kept when left out)"),
          fields: z
            .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
            .optional()
            .describe("Field values to set, by field name, e.g. {plan: 'pro'} (optional; other fields are kept)"),
        })
      )
      .describe(`The people to add or update, 1-${MAX_PEOPLE}`),
    subscribe: z
      .boolean()
      .describe(
        "Required. true subscribes every person in this call to the workspace's emails: only for people who agreed, " +
          "after the user confirmed the number. false subscribes nobody."
      ),
  },
  handler: async ({ project_id, people, subscribe }, { client }) => {
    if (people.length === 0) throw new ValidationError("people is empty. Send 1-100 people.");
    if (people.length > MAX_PEOPLE) {
      throw new ValidationError(`import_external_users takes at most ${MAX_PEOPLE} people per call; got ${people.length}. Split them into calls of ${MAX_PEOPLE}.`);
    }

    // Rows are named by position only: ids and addresses can be personal data, and refusals are logged.
    const problems: string[] = [];
    const firstRow = new Map<string, number>();
    const users = people.map((p, i) => {
      const row = `people[${i}]`;
      const id = p.id;
      const email = p.email.trim();
      if (!id.trim()) problems.push(`${row}: id is empty`);
      else if (firstRow.has(id)) problems.push(`${row}: same id as people[${firstRow.get(id)}]`);
      else firstRow.set(id, i);
      if (!validEmail(email)) problems.push(`${row}: email is not a valid address`);

      const fields = Object.entries(p.fields ?? {}).map(([name, value]) => ({ name: name.trim(), value: String(value) }));
      for (const f of fields) {
        if (!f.name) problems.push(`${row}: a field name is empty`);
        else if (f.value.length > MAX_VALUE) problems.push(`${row}: field ${f.name} is longer than ${MAX_VALUE} characters`);
      }
      const name = p.name?.trim();
      return {
        id,
        email,
        // An empty name would wipe the stored one; left out, it is kept.
        ...(name ? { name } : {}),
        is_subscribed: subscribe,
        ...(fields.length ? { fields } : {}),
      };
    });
    if (problems.length) throw new ValidationError(`Nothing was imported. ${problems.join("; ")}.`);

    const data = await client.graphql<{ importExternalUsers: { added: number; updated: number } }>(
      `mutation ImportPeople($input: ImportExternalUsersInput!) {
         importExternalUsers(input: $input) { added updated }
       }`,
      { input: { project_id, users, merge_fields: true } },
    );

    // A new field name is registered only while the workspace has room; past the limit its value is dropped.
    const sent = [...new Set(users.flatMap((u) => (u.fields ?? []).map((f) => f.name)))];
    let notSaved: string[] = [];
    if (sent.length) {
      try {
        const known = (await client.graphql<{ segments: string[] }>(`query Fields($project_id: ID!) { segments(project_id: $project_id) }`, { project_id })).segments;
        notSaved = sent.filter((name) => (name.startsWith("$") ? !BUILT_IN_FIELDS.includes(name) : !known.includes(name)));
      } catch {
        // The import is done; without the field list the answer just leaves this out.
      }
    }

    return {
      ...data.importExternalUsers,
      subscribed_to_email: subscribe ? "every person in this call" : "nobody (people who already followed are unchanged)",
      ...(notSaved.length
        ? { fields_not_saved: notSaved, fields_note: "These fields are not among the workspace's fields (list_segments), so their values were dropped: the workspace has no room for more fields, or the name is reserved." }
        : {}),
      note: "Audience totals can take up to an hour to include new people.",
    };
  },
});
