/**
 * publish_post — Takes a draft (or a scheduled post) live now, with the dashboard's publish options. Kept as a
 * separate explicit tool so publishing is always a deliberate action. A post that is already live keeps its
 * date; only the options passed change.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { publishInputs, runPublish, PLAN_NOTE } from "./publishSummary.js";

export default defineTool({
  name: "publish_post",
  title: "Publish Post",
  description:
    "Publishes a draft post so it becomes live now. Only call this when the user explicitly asks to publish. " +
    "To publish at a future date use schedule_post instead. Options: email_subscribers, pin, expire_at, boosters. " +
    "dry_run: true saves nothing and answers what would happen (when it goes live, the channels, how many " +
    "subscribers the email reaches, warnings). Before publishing with email, run dry_run, tell the person the " +
    "number, and send only after they agree. Every publish answers the same summary; `published` says whether " +
    "the post is live after the save. On a post that is already live the date is kept and only the options " +
    "passed are applied. An in-app message (banner or pop-up) goes live unpaused and takes the place of the " +
    "live one of its kind; before publishing, run dry_run and tell the user who sees it and what it replaces (in_app). " +
    "A Modal in-app message is refused: the widget does not show it. An NPS survey likewise goes live unpaused and " +
    "takes the place of the live survey; tell the user who sees it and what it replaces (survey). " +
    PLAN_NOTE,
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    post_id: z.string().describe("The post ID to publish"),
    ...publishInputs,
  },
  handler: async (args, { client }) => runPublish(client, args, "now"),
});
