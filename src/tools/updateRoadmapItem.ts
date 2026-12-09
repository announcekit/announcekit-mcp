/**
 * update_roadmap_item — Changes only the fields that are sent; labels and the
 * item's position in its column are kept.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import { SUMMARY_MAX, SUMMARY_REFUSAL, fetchIssue, roadmapItemSummary, saveIssueChanges } from "./roadmapCommon.js";

export default defineTool({
  name: "update_roadmap_item",
  title: "Update Roadmap Item",
  description:
    "Changes an existing roadmap item; only the fields you send change, everything else (labels, its position in " +
    "the column) is kept. status_id moves it to that column (list_roadmap), at the end. due_at: null clears the " +
    "date.",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    roadmap_item_id: z.string().describe("The roadmap item ID (from list_roadmap)"),
    title: z.string().min(1).optional().describe("New title"),
    summary: z.string().max(SUMMARY_MAX, SUMMARY_REFUSAL).optional().describe("New description, up to 4,000 characters"),
    due_at: z.string().nullable().optional().describe("Due date as YYYY-MM-DD; null clears it"),
    status_id: z.string().optional().describe("Move to this status column (id from list_roadmap), at the end"),
    label_ids: z.array(z.string()).optional().describe("The item's labels, replacing the current ones (an empty list removes them)"),
  },
  handler: async ({ project_id, roadmap_item_id, ...changes }, { client }) => {
    if (Object.values(changes).every((v) => v === undefined)) {
      throw new ValidationError("Nothing to change. Send at least one of title, summary, due_at, status_id or label_ids.");
    }
    const current = await fetchIssue(client, project_id, roadmap_item_id);
    const saved = await saveIssueChanges(client, project_id, current, changes);
    return { saved: true, item: roadmapItemSummary(saved) };
  },
});
