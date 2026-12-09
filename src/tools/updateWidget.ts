/**
 * update_widget — Changes a widget's name, or a modern widget's greeting,
 * description and palette colours. Everything else on the widget stays as it was.
 *
 * saveWidget replaces `options` whole and needs mode, action, ga_cookie_status
 * and content_to_show on every call, so the tool reads the widget right before
 * the save and sends those back as read, with only the changed option keys
 * merged in. `theme` and `version` are not sent, so the API leaves them alone.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import {
  CLASSIC_REFUSAL,
  HEX_COLOR,
  WIDGET_FIELDS,
  isModern,
  mergeOptions,
  readWidget,
  widgetResult,
  type WidgetRecord,
} from "./widgetCommon.js";

export const THEMES_REFUSAL = "Widget colours need Themes, which this workspace's plan does not include.";

const color = z.string().regex(HEX_COLOR, "Use a hex colour like '#3778FF'.");

export default defineTool({
  name: "update_widget",
  title: "Update Widget",
  description:
    "Changes a widget's name, and on a widget with the modern layout its header greeting, description and " +
    "palette colours (primary, secondary, background, card_background, text; hex like '#3778FF'; colours need " +
    "the Themes capability, see get_workspace). Only what " +
    "is sent changes; every other setting stays as it was. The modern layout has no title or main colour; " +
    "classic-layout texts and colours, and every other setting, are changed in the dashboard. The widget is " +
    "live on the customer's website and a change shows at once: before calling, tell the user exactly what " +
    "will change and wait for a yes. Read the widget first with get_widget.",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    widget_id: z.string().describe("The widget ID (from list_widgets)"),
    name: z.string().trim().min(1).max(64).optional().describe("The widget's name in the dashboard (max 64 characters)"),
    greeting: z.string().max(200).optional().describe("Modern layout: the header greeting (max 200 characters)"),
    description: z.string().max(200).optional().describe("Modern layout: the header description (max 200 characters)"),
    colors: z
      .object({
        primary: color.optional(),
        secondary: color.optional(),
        background: color.optional(),
        card_background: color.optional(),
        text: color.optional(),
      })
      .strict()
      .optional()
      .describe("Modern layout: palette colours to change, hex values"),
  },
  handler: async ({ project_id, widget_id, name, greeting, description, colors }, { client }) => {
    const texts = Object.fromEntries(
      Object.entries({ greeting, description }).filter(([, v]) => v !== undefined),
    );
    const colorChanges = Object.fromEntries(Object.entries(colors ?? {}).filter(([, v]) => v !== undefined));
    const changesOptions = Object.keys(texts).length > 0 || Object.keys(colorChanges).length > 0;
    if (name === undefined && !changesOptions) {
      throw new ValidationError("Nothing to change: send name, greeting, description or colors.");
    }

    // The dashboard shows the Style tab only with Themes; the API does not check it.
    if (Object.keys(colorChanges).length > 0) {
      const { project } = await client.graphql<{ project: { plan: { hasThemes: boolean } } }>(
        `query WidgetThemes($project_id: ID!) { project(project_id: $project_id) { plan { hasThemes } } }`,
        { project_id },
      );
      if (!project.plan.hasThemes) throw new ValidationError(THEMES_REFUSAL);
    }

    // Read and save back to back; nothing is cached between calls.
    const widget = await readWidget(client, project_id, widget_id);
    if (changesOptions && !isModern(widget)) throw new ValidationError(CLASSIC_REFUSAL);

    const options = changesOptions ? mergeOptions(widget.options, texts, colorChanges) : (widget.options ?? {});
    const data = await client.graphql<{ saveWidget: WidgetRecord }>(
      `mutation UpdateWidget($project_id: ID!, $widget_id: ID, $mode: String!, $name: String, $action: String!,
         $options: JSONObject!, $ga_cookie_status: String!, $content_to_show: String!, $type: String, $layout: String) {
         saveWidget(project_id: $project_id, widget_id: $widget_id, mode: $mode, name: $name, action: $action,
           options: $options, ga_cookie_status: $ga_cookie_status, content_to_show: $content_to_show,
           type: $type, layout: $layout) { ${WIDGET_FIELDS} }
       }`,
      {
        project_id,
        widget_id,
        mode: widget.mode,
        name: name ?? widget.name,
        action: widget.action,
        // JSONObject scalar parses its input with JSON.parse, so it must be a JSON string.
        options: JSON.stringify(options),
        // The dashboard's fallbacks when a stored value is empty.
        ga_cookie_status: widget.ga_cookie_status || "active",
        content_to_show: widget.content_to_show || "post",
        // Needed by the API's NPS add-on check.
        type: widget.type,
        layout: widget.layout,
      },
    );

    const saved = data.saveWidget;
    const savedRecord = typeof saved.options === "string" ? { ...saved, options: JSON.parse(saved.options) } : saved;
    return {
      updated: true,
      widget: widgetResult(savedRecord),
      note: "The change is live on the customer's website now (it can take a minute to show).",
    };
  },
});
