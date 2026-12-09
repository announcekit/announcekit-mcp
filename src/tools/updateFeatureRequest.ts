/**
 * update_feature_request — Changes only the fields that are sent; labels, other
 * languages and the roadmap link are kept.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import { assertNotPending, featureRequestSummary, fetchFeatureRequest, saveFeatureRequestChanges } from "./featureRequestCommon.js";

export default defineTool({
  name: "update_feature_request",
  title: "Update Feature Request",
  description:
    "Changes an existing feature request; only the fields you send change, everything else (labels, other " +
    "languages, the roadmap link) is kept. title and summary change one language: locale, default the workspace's " +
    "default language. roadmap_item_id links the request to that roadmap item (list_roadmap); the item's column " +
    "is the request's place on the roadmap. A link cannot be removed here. An approved request that is not " +
    "internal or archived shows on the public portal.",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    feature_request_id: z.string().describe("The feature request ID (from list_feature_requests)"),
    title: z.string().min(1).optional().describe("New title in `locale`"),
    summary: z.string().optional().describe("New description in `locale`"),
    locale: z
      .string()
      .optional()
      .describe("Language of title/summary, e.g. 'de'; default the workspace's default language. A language the request does not have yet needs a title."),
    label_ids: z.array(z.string()).optional().describe("The request's labels, replacing the current ones (an empty list removes them)"),
    approved: z
      .boolean()
      .optional()
      .describe("true approves a pending request. A request cannot be set back to pending (false is refused): archive it instead."),
    archived: z.boolean().optional().describe("Archive (true; this also approves it, as rejecting in the dashboard does) or unarchive (false)"),
    internal: z.boolean().optional().describe("Internal: visible to the team only"),
    roadmap_item_id: z.string().optional().describe("Link the request to this roadmap item (id from list_roadmap)"),
  },
  handler: async ({ project_id, feature_request_id, locale, ...changes }, { client }) => {
    const sent = Object.entries(changes).filter(([, v]) => v !== undefined);
    if (sent.length === 0) {
      throw new ValidationError(
        "Nothing to change. Send at least one of title, summary, label_ids, approved, archived, internal or roadmap_item_id.",
      );
    }
    if (locale !== undefined && changes.title === undefined && changes.summary === undefined) {
      throw new ValidationError("locale only selects the language of title and summary. Send a title or summary with it.");
    }
    assertNotPending(changes);
    const current = await fetchFeatureRequest(client, project_id, feature_request_id);
    const saved = await saveFeatureRequestChanges(client, project_id, current, { ...changes, locale });
    return { saved: true, feature_request: featureRequestSummary(saved) };
  },
});
