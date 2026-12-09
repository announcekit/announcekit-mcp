/**
 * save_label — Creates (or updates) a label.
 *
 * saveLabel replaces `options` whole, so an update reads the stored options and
 * changes only the flags that are sent. A new label starts from the dashboard's
 * new-label defaults (every surface on). On a modular workspace a surface whose
 * product the plan lacks is stored off, as the dashboard does.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import { appliesTo, parseLabelOptions } from "./labelOptions.js";

interface Result {
  saveLabel: { id: string; name: string; color: string; options?: unknown } | null;
}

interface Context {
  project: {
    pricing_model: string | null;
    plan: { hasChangelog: boolean; hasFeatureRequest: boolean; hasKnowledgeBase: boolean };
  };
  labels: Array<{ id: string; options: unknown }>;
}

export default defineTool({
  name: "save_label",
  title: "Save Label",
  description:
    "Creates a label (or updates one if label_id is given). The `applies_to_*` flags control where the label " +
    "can be used: posts, feature requests, roadmap, Knowledge Base articles. On an update only the flags you send " +
    "change. A new label is usable everywhere the workspace's products allow unless a flag turns it off.",
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    name: z.string().describe("Label name"),
    color: z.string().describe("Hex color without '#', e.g. 'FF0000'"),
    label_id: z.string().optional().describe("Update an existing label instead of creating"),
    applies_to_posts: z.boolean().optional().describe("Usable on posts (new label: default true)"),
    applies_to_feature_requests: z.boolean().optional().describe("Usable on feature requests (new label: default true)"),
    applies_to_roadmap: z.boolean().optional().describe("Usable on roadmap items (new label: default true)"),
    applies_to_articles: z.boolean().optional().describe("Usable on Knowledge Base articles (new label: default true)"),
  },
  handler: async (args, { client }) => {
    const ctx = await client.graphql<Context>(
      `query SaveLabelContext($project_id: ID!) {
         project(project_id: $project_id) { pricing_model plan { hasChangelog hasFeatureRequest hasKnowledgeBase } }
         labels(project_id: $project_id) { id options }
       }`,
      { project_id: args.project_id },
    );

    let stored: Record<string, unknown> | undefined;
    if (args.label_id !== undefined) {
      const label = ctx.labels.find((l) => String(l.id) === String(args.label_id));
      if (!label) throw new ValidationError(`Label ${args.label_id} is not a label of this workspace. Use list_labels for valid ids.`);
      stored = parseLabelOptions(label.options);
    }

    // The dashboard (settings/labels): on a modular workspace a surface without its product is stored off.
    const plan = ctx.project.plan;
    const modular = ctx.project.pricing_model === "modular";
    const owns: Record<string, boolean> = {
      post: !modular || !!plan.hasChangelog,
      feature_request: !modular || !!plan.hasFeatureRequest,
      roadmap: !modular || !!plan.hasFeatureRequest,
      knowledge_base: !modular || !!plan.hasKnowledgeBase,
    };
    const sent: Record<string, boolean | undefined> = {
      post: args.applies_to_posts,
      feature_request: args.applies_to_feature_requests,
      roadmap: args.applies_to_roadmap,
      knowledge_base: args.applies_to_articles,
    };
    const options: Record<string, unknown> = { ...(stored ?? {}) };
    for (const key of Object.keys(owns)) {
      const value = sent[key] ?? (stored ? undefined : true);
      if (value !== undefined) options[key] = owns[key] && value;
    }

    const data = await client.graphql<Result>(
      `mutation SaveLabel($project_id:ID!,$label_id:ID,$name:String!,$color:String!,$options:JSONObject!){
         saveLabel(project_id:$project_id,label_id:$label_id,name:$name,color:$color,options:$options){ id name color }
       }`,
      {
        project_id: args.project_id,
        label_id: args.label_id,
        name: args.name,
        color: args.color.replace(/^#/, ""),
        // JSONObject scalar parses its input with JSON.parse, so it must be a JSON string.
        options: JSON.stringify(options),
      },
    );
    const label = data.saveLabel;
    return { saved: true, label: label && { id: label.id, name: label.name, color: label.color, applies_to: appliesTo(options) } };
  },
});
