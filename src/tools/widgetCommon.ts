/**
 * widgetCommon.ts — Reads a widget and turns it into what the dashboard shows,
 * and merges a change into its options without touching any other key.
 *
 * Option keys come from the dashboard's widget configurator (new-v2) and the
 * widget renderer (packages/widget-v2). The modern layout shows a greeting and
 * a description and uses five palette colours; the classic layout shows a title
 * and one main colour. Classic texts and colours are not writable here.
 */

import type { AnnouncekitClient } from "../client/announcekitClient.js";
import { loadConfig } from "../config.js";

export const WIDGET_FIELDS = "id name slug mode action type layout content_to_show ga_cookie_status options";

export interface WidgetRecord {
  id: string;
  name: string;
  slug: string;
  mode: string | null;
  action: string | null;
  type: string | null;
  layout: string | null;
  content_to_show: string | null;
  ga_cookie_status: string | null;
  options: Record<string, unknown> | null;
}

/** Writable modern texts: tool name → option key. */
export const TEXT_KEYS = {
  greeting: "widget-header-greeting",
  description: "widget-header-description",
} as const;

/** Writable modern colours: tool name → option key. Stored as 6 hex digits without '#'. */
export const COLOR_KEYS = {
  primary: "modern-widget-primary-color",
  secondary: "modern-widget-secondary-color",
  background: "modern-widget-background-color",
  card_background: "modern-widget-card-background-color",
  text: "modern-widget-text-color",
} as const;

/** The dashboard's default palette (PRESET_PALETTES.default), used when a widget has none stored. */
export const DEFAULT_PALETTE: Record<string, string> = {
  "modern-widget-primary-color": "F7F9FD",
  "modern-widget-secondary-color": "D9E8FF",
  "modern-widget-background-color": "3778FF",
  "modern-widget-card-background-color": "FFFFFF",
  "modern-widget-text-color": "667D9F",
};

export const HEX_COLOR = /^#?[0-9a-fA-F]{6}$/;

export const CLASSIC_REFUSAL =
  "Texts and colours can only be changed here on widgets with the modern layout. Change this widget's texts and colours in the dashboard.";

export type TextChanges = Partial<Record<keyof typeof TEXT_KEYS, string>>;
export type ColorChanges = Partial<Record<keyof typeof COLOR_KEYS, string>>;

export const isModern = (w: Pick<WidgetRecord, "layout">) => w.layout === "modern";

/**
 * The widget's options with only the sent texts and colours replaced. Every
 * other key keeps its value and order. A modern widget that has never stored a
 * palette gets the dashboard's default one first, as the dashboard's own save
 * does, so the colours not sent stay the ones the dashboard shows.
 */
export function mergeOptions(
  options: Record<string, unknown> | null,
  texts: TextChanges = {},
  colors: ColorChanges = {},
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...(options ?? {}) };
  const colorEntries = Object.entries(colors).filter(([, v]) => v !== undefined);
  if (colorEntries.length && merged[COLOR_KEYS.primary] === undefined) {
    for (const [key, value] of Object.entries(DEFAULT_PALETTE)) if (merged[key] === undefined) merged[key] = value;
  }
  for (const [name, value] of Object.entries(texts)) {
    if (value !== undefined) merged[TEXT_KEYS[name as keyof typeof TEXT_KEYS]] = value;
  }
  for (const [name, value] of colorEntries) {
    merged[COLOR_KEYS[name as keyof typeof COLOR_KEYS]] = String(value).replace(/^#/, "").toUpperCase();
  }
  return merged;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const hex = (v: unknown) => (typeof v === "string" && v ? `#${v.replace(/^#/, "")}` : null);

/** A JSON list of { id, label, checked } stored as a string option; null when unset or unreadable. */
function itemList(v: unknown): Array<{ id: string; label: string; shown: boolean }> | null {
  if (typeof v !== "string" || !v) return null;
  try {
    const items = JSON.parse(v);
    if (!Array.isArray(items)) return null;
    return items
      .filter((i) => i && typeof i.id === "string")
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((i) => ({ id: i.id, label: typeof i.label === "string" ? i.label : i.id, shown: i.checked !== false }));
  } catch {
    return null;
  }
}

const SHOWS: Record<string, string> = {
  post: "posts",
  feature_request: "feature requests",
  feature_request_form: "the suggest-feature form",
  knowledge_base: "Knowledge Base",
};

export function widgetEditUrl(id: string): string {
  return `${loadConfig().apiBaseUrl.replace(/\/+$/, "")}/dashboard/settings/widget/${id}`;
}

/** The widget as the dashboard shows it. Raw options, custom CSS and theme are never included. */
export function widgetResult(w: WidgetRecord) {
  const o = w.options ?? {};
  const base = {
    id: String(w.id),
    name: w.name,
    type: w.type ?? "widget",
    mode: w.mode,
    action: w.action,
    layout: w.layout ?? "classic",
    landing_page: SHOWS[w.content_to_show || "post"] ?? w.content_to_show,
  };

  if (isModern(w)) {
    const palette = o[COLOR_KEYS.background] === undefined ? { ...DEFAULT_PALETTE, ...o } : o;
    const headerStyle = str(o.headerStyle) || "large";
    const headerShowsTexts = headerStyle !== "bar" && headerStyle !== "hidden";
    return {
      ...base,
      header_style: headerStyle,
      texts: {
        greeting: str(o[TEXT_KEYS.greeting]),
        greeting_shown: headerShowsTexts && o.show_greetings_message !== false,
        description: str(o[TEXT_KEYS.description]),
        description_shown: headerShowsTexts && o.show_description !== false,
      },
      colors: Object.fromEntries(Object.entries(COLOR_KEYS).map(([name, key]) => [name, hex(palette[key])])),
      navigation_tabs: itemList(o.navigationItems) ?? "default",
      home_sections: itemList(o.homeItems) ?? "default",
      edit_url: widgetEditUrl(String(w.id)),
    };
  }

  return {
    ...base,
    texts: {
      title: str(o["widget-common-title"]) || null,
      title_note: "Empty title: the widget shows the portal's name.",
    },
    colors: { main: hex(o["widget-common-accent-color"]) ?? "#3778FF" },
    search_hidden: o["widget-common-hide-search"] === true,
    feature_request_button_hidden: o["widget-common-hide-feature-request"] === true,
    subscriptions_disabled: o["widget-common-disable-subscriptions"] === true,
    note: "Classic layout: texts and colours are changed in the dashboard (edit_url).",
    edit_url: widgetEditUrl(String(w.id)),
  };
}

export async function readWidget(client: AnnouncekitClient, project_id: string, widget_id: string): Promise<WidgetRecord> {
  const data = await client.graphql<{ widget: WidgetRecord }>(
    `query GetWidget($project_id: ID!, $widget_id: ID!) {
       widget(project_id: $project_id, widget_id: $widget_id) { ${WIDGET_FIELDS} }
     }`,
    { project_id, widget_id },
  );
  const w = data.widget;
  // The JSONObject scalar returns an object; tolerate a JSON string too.
  return typeof w.options === "string" ? { ...w, options: JSON.parse(w.options) } : w;
}
