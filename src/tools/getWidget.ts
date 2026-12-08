/**
 * get_widget — One widget's setup as the dashboard shows it: texts, colours,
 * landing page, tabs and sections. Raw options and custom CSS are left out.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { readWidget, widgetResult } from "./widgetCommon.js";

export default defineTool({
  name: "get_widget",
  title: "Get Widget",
  description:
    "Returns one widget's setup as the dashboard shows it: name, type, mode, action, layout, landing page, " +
    "its texts and colours, which tabs and home sections are shown (modern layout), and edit_url (the " +
    "widget's settings page; it opens in the workspace selected in the dashboard). Find the widget id with " +
    "list_widgets. Change the name, or a modern widget's texts and colours, with update_widget.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    widget_id: z.string().describe("The widget ID (from list_widgets)"),
  },
  handler: async ({ project_id, widget_id }, { client }) => {
    return { widget: widgetResult(await readWidget(client, project_id, widget_id)) };
  },
});
