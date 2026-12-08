/**
 * list_segments — Lists the project's segment fields and saved segment profiles.
 * Needed when targeting a post with segment_filters, and for the audience
 * filters of list_external_users and save_segment.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { profileTree, treeRules } from "./audienceFilter.js";
import { serializeFilter } from "./widgetTargeting.js";

interface SegmentsResult {
  segments: string[];
  segmentProfiles: Array<{ title: string; rules: unknown }>;
}

export default defineTool({
  name: "list_segments",
  title: "List Segments",
  description:
    "Lists the audience segment fields and saved segment profiles of a project, each profile with its rules as " +
    "{all|any: [conditions or groups]}, the same conditions list_external_users `where` and save_segment take " +
    "(null when the stored rules have another shape), and as `segment_filters`, the value create_post / " +
    "update_post take to target a post with it. Use when the user wants to target an announcement to a " +
    "specific audience or filter people.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
  },
  handler: async ({ project_id }, { client }) => {
    const data = await client.graphql<SegmentsResult>(
      `query ListSegments($project_id: ID!) {
         segments(project_id: $project_id)
         segmentProfiles(project_id: $project_id) { title rules }
       }`,
      { project_id },
    );
    const profiles = data.segmentProfiles.map((p) => {
      const tree = profileTree(p);
      // segment_filters is the value create_post / update_post take to target a post with this segment.
      return { title: p.title, rules: treeRules(tree), segment_filters: serializeFilter(tree) };
    });
    return { segment_fields: data.segments, profiles };
  },
});
