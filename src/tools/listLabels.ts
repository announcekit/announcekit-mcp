/**
 * list_labels — Lists the labels in a project.
 * Label IDs are taken from here when assigning labels while creating a post.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { appliesTo } from "./labelOptions.js";

interface LabelsResult {
  labels: Array<{ id: string; name: string; color: string; options: unknown }>;
}

export default defineTool({
  name: "list_labels",
  title: "List Labels",
  description:
    "Lists the labels in a project. Use the IDs from here to decide which label to assign when creating a post. " +
    "applies_to says where each label can be used (posts, feature_requests, roadmap, articles).",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
  },
  handler: async ({ project_id }, { client }) => {
    const data = await client.graphql<LabelsResult>(
      `query ListLabels($project_id: ID!) {
         labels(project_id: $project_id) { id name color options }
       }`,
      { project_id }
    );
    const labels = data.labels.map((l) => ({ id: l.id, name: l.name, color: l.color, applies_to: appliesTo(l.options) }));
    return { count: labels.length, labels };
  },
});
