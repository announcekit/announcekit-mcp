/**
 * schedule_post — Schedules a post to go live at a future date/time, with the dashboard's publish options.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { publishInputs, runPublish, PLAN_NOTE } from "./publishSummary.js";

export default defineTool({
  name: "schedule_post",
  title: "Schedule Post",
  description:
    "Schedules a post to become visible at a future date/time, in UTC (its status becomes Scheduled). Use " +
    "publish_post to go live immediately instead. Options: email_subscribers (sent when the post goes live), " +
    "pin, expire_at, boosters. dry_run: true saves nothing and answers what would happen. Before scheduling " +
    "with email, run dry_run, tell the person how many subscribers it reaches, and send only after they agree. " +
    "An in-app message goes live unpaused and takes the place of the live one of its kind; before scheduling, run " +
    "dry_run and tell the user who sees it and what it replaces (in_app). A Modal in-app message is refused: the " +
    "widget does not show it. An NPS survey likewise goes live unpaused and takes the place of the live survey; " +
    "tell the user who sees it and what it replaces (survey). " +
    PLAN_NOTE,
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    post_id: z.string().describe("The post ID to schedule"),
    visible_at: z
      .string()
      .describe("When the post should go live (ISO datetime or YYYY-MM-DD, UTC, in the future)"),
    ...publishInputs,
  },
  handler: async ({ visible_at, ...args }, { client }) => {
    const when = new Date(visible_at);
    if (isNaN(when.getTime())) throw new Error("Invalid visible_at date");
    if (when.getTime() <= Date.now()) {
      throw new Error("visible_at must be in the future — use publish_post to go live now.");
    }
    return runPublish(client, args, when.toISOString());
  },
});
