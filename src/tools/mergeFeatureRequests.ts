/**
 * merge_feature_requests — Merges a duplicate feature request into the one that
 * is kept. Cannot be undone: the duplicate is removed.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";

interface Result {
  mergeFeatureRequest: boolean;
}

export default defineTool({
  name: "merge_feature_requests",
  title: "Merge Feature Requests",
  description:
    "Merges the feature request duplicate_id into keep_id. Votes (a person who voted for both counts once) and " +
    "comments move to keep_id, and duplicate_id is removed. The duplicate's replies, labels, languages and roadmap " +
    "link are not carried over. This cannot be undone: before calling, name both requests to the user (their " +
    "titles from get_feature_request: which one is kept and which one disappears) and wait for a clear yes.",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    keep_id: z.string().describe("The feature request that is kept and receives the votes and comments"),
    duplicate_id: z.string().describe("The duplicate feature request that is removed"),
  },
  handler: async ({ project_id, keep_id, duplicate_id }, { client }) => {
    const kept = keep_id.trim();
    const removed = duplicate_id.trim();
    if (kept === removed) {
      throw new ValidationError("keep_id and duplicate_id are the same request; give two different feature requests.");
    }
    // The app removes feature_request_id and keeps merged_feature_request_id.
    const data = await client.graphql<Result>(
      `mutation MergeFeatureRequests($project_id: ID!, $feature_request_id: ID!, $merged_feature_request_id: ID!) {
         mergeFeatureRequest(project_id: $project_id, feature_request_id: $feature_request_id, merged_feature_request_id: $merged_feature_request_id)
       }`,
      { project_id, feature_request_id: removed, merged_feature_request_id: kept },
    );
    return { merged: data.mergeFeatureRequest, kept_id: kept, removed_id: removed };
  },
});
