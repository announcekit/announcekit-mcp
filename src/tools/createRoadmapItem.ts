/**
 * create_roadmap_item — Creates (or updates) a roadmap item under a status column,
 * and can link a feature request to it.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ApiError } from "../core/errors.js";
import { SUMMARY_MAX, SUMMARY_REFUSAL, fetchIssue, saveIssueChanges } from "./roadmapCommon.js";
import { fetchFeatureRequest, saveFeatureRequestChanges } from "./featureRequestCommon.js";

interface Result {
  saveIssue: { id: string; title: string; status: { id: string; name: string } };
}

export default defineTool({
  name: "create_roadmap_item",
  title: "Create Roadmap Item",
  description:
    "Creates a roadmap item in a status column. Use list_roadmap first to get valid status_id values. " +
    "feature_request_id links that request to the item, as the dashboard's Move to roadmap does. To change an " +
    "existing item use update_roadmap_item; issue_id here still updates one, keeping its labels unless labels " +
    "are sent and its position unless it moves to another column.",
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    status_id: z.string().describe("The status/column ID (from list_roadmap)"),
    title: z.string().describe("Item title"),
    summary: z.string().max(SUMMARY_MAX, SUMMARY_REFUSAL).optional().describe("Description (optional), up to 4,000 characters"),
    due_at: z.string().optional().describe("Due date (YYYY-MM-DD, optional)"),
    labels: z.array(z.string()).optional().describe("Label IDs (optional)"),
    issue_id: z.string().optional().describe("Update this existing item instead of creating one (prefer update_roadmap_item)"),
    feature_request_id: z.string().optional().describe("Link this feature request to the item (optional)"),
  },
  handler: async ({ project_id, status_id, title, summary, due_at, labels, issue_id, feature_request_id }, { client }) => {
    // Read the request first, so a wrong id is refused before an item is created.
    const request = feature_request_id ? await fetchFeatureRequest(client, project_id, feature_request_id) : null;

    let item: Result["saveIssue"];
    if (issue_id) {
      const current = await fetchIssue(client, project_id, issue_id);
      const saved = await saveIssueChanges(client, project_id, current, { status_id, title, summary, due_at, label_ids: labels });
      item = { id: saved.id, title: saved.title, status: saved.status };
    } else {
      const data = await client.graphql<Result>(
        `mutation SaveIssue($project_id:ID!,$status_id:ID!,$title:String!,$summary:String,$due_at:Date,$labels:[ID!]){
           saveIssue(project_id:$project_id,status_id:$status_id,title:$title,summary:$summary,due_at:$due_at,labels:$labels){
             id title status { id name }
           }
         }`,
        { project_id, status_id, title, summary, due_at, labels },
      );
      item = data.saveIssue;
    }

    if (!request) return { saved: true, item };
    try {
      await saveFeatureRequestChanges(client, project_id, request, { roadmap_item_id: item.id });
    } catch (err) {
      const reason = (err instanceof Error ? err.message : String(err)).replace(/\.$/, "");
      throw new ApiError(
        `Roadmap item ${item.id} was saved, but linking feature request ${request.id} to it failed (${reason}). ` +
          `Link it with update_feature_request (roadmap_item_id ${item.id}); do not create the item again.`,
      );
    }
    return { saved: true, item, linked_feature_request_id: request.id };
  },
});
