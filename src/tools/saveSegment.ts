/**
 * save_segment — Creates a saved segment, or changes one with overwrite: true.
 * The API's create overwrites a segment with the same title without a word, so
 * the tool reads the saved segments first and decides.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import { rulesSchema, rulesTree, segmentProfiles, titleList } from "./audienceFilter.js";

export default defineTool({
  name: "save_segment",
  title: "Save Segment",
  description:
    "Creates a saved segment (audience profile) with a title and rules, or changes an existing one's rules with " +
    "`overwrite: true`. Without overwrite an existing title is refused; with it, an unknown title is refused (it " +
    "cannot rename). Rules are {all|any: [...]} of conditions {field, operator, value} and at most one more level " +
    "of groups; fields and current segments come from list_segments. Changing a saved segment does not change " +
    "posts that were already targeted with it: each post keeps its own copy of the rules.",
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    title: z
      .string()
      .trim()
      .min(1, "title is empty.")
      .max(64, "A segment title can be at most 64 characters.")
      .describe("The segment's title (1 to 64 characters)"),
    rules: rulesSchema,
    overwrite: z.boolean().optional().describe("true to change the rules of the existing segment with this title"),
  },
  handler: async ({ project_id, title, rules, overwrite }, { client }) => {
    if (!title.trim()) throw new ValidationError("title is empty.");
    const filter = rulesTree(rules);

    const profiles = await segmentProfiles(client, project_id);
    const existing = profiles.find((p) => p.title === title);
    if (existing && !overwrite) {
      throw new ValidationError(`A saved segment titled "${title}" already exists. Pass overwrite: true to change its rules, or choose another title.`);
    }
    if (!existing && overwrite) {
      throw new ValidationError(`No saved segment is titled "${title}", so there is nothing to overwrite. Leave overwrite out to create it. ${titleList(profiles)}`);
    }

    if (existing) {
      // Keep whatever else the stored rules carry; only the filter changes.
      let stored = existing.rules;
      if (typeof stored === "string") {
        try {
          stored = JSON.parse(stored);
        } catch {
          stored = null;
        }
      }
      if (!stored || typeof stored !== "object" || Array.isArray(stored)) stored = {};
      await client.graphql(
        `mutation EditSegment($project_id: ID!, $title: String!, $rules: JSONObject!) {
           editSegmentProfile(project_id: $project_id, title: $title, rules: $rules) { title }
         }`,
        { project_id, title, rules: JSON.stringify({ ...(stored as Record<string, unknown>), filter }) },
      );
      return {
        saved: "changed",
        title,
        rules,
        note: "Posts already targeted with this segment keep their own copy of the old rules.",
      };
    }

    await client.graphql(
      `mutation CreateSegment($project_id: ID!, $title: String!, $rules: JSONObject!) {
         createSegmentProfile(project_id: $project_id, title: $title, rules: $rules) { title }
       }`,
      { project_id, title, rules: JSON.stringify({ filter }) },
    );
    return { saved: "created", title, rules };
  },
});
