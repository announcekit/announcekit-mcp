/**
 * toolAccess.ts — Which tools a connection may use (ANN-2176).
 *
 * The AnnounceKit API answers `apiAccessSummary` for the credential: across the
 * workspaces it reaches, the highest level it has in each permission area, and
 * the products those workspaces have. A tool is listed when the credential has
 * every level the tool needs and, for a tool with a product of its own, some
 * workspace has that product. The API still decides every call per workspace;
 * this only keeps tools the connection can never use out of the list.
 *
 * The needs mirror the API's rules for the fields each tool calls. Keep them
 * here, not in the tool files.
 */

import type { AnnouncekitClient } from "../client/announcekitClient.js";
import type { AnyToolDefinition } from "./tool.js";
import { AuthError, RateLimitError, UnreachableError } from "./errors.js";

type Level = "none" | "read" | "write";
type Need = [area: string, level: Level];

export interface AccessSummary {
  areas: Array<{ key: string; name: string; level: string }>;
  products: string[];
}

const read = (area: string): Need => [area, "read"];
const write = (area: string): Need => [area, "write"];

const TOOL_NEEDS: Record<string, { needs: Need[]; product?: string }> = {
  list_projects: { needs: [] },
  get_workspace: { needs: [] },
  list_labels: { needs: [read("setup")] },
  save_label: { needs: [write("setup")] },
  list_widgets: { needs: [read("setup")] },
  get_widget: { needs: [read("setup")] },
  update_widget: { needs: [write("setup")] },
  list_feeds: { needs: [read("setup")] },
  get_portal: { needs: [read("setup")] },
  list_posts: { needs: [read("posts")] },
  get_post: { needs: [read("posts")] },
  create_post: { needs: [write("posts")] },
  update_post: { needs: [write("posts")] },
  update_post_locale: { needs: [write("posts")] },
  duplicate_post: { needs: [write("posts")] },
  // A live or scheduled post also needs Publish & send; the API refuses that per call.
  archive_post: { needs: [write("posts")] },
  unarchive_post: { needs: [write("posts")] },
  prepare_image_upload: { needs: [write("posts")] },
  publish_post: { needs: [write("posts"), write("publish")] },
  schedule_post: { needs: [write("posts"), write("publish")] },
  list_post_templates: { needs: [read("posts")] },
  save_post_template: { needs: [write("posts")] },
  // A live or scheduled message also needs Publish & send; the API refuses that per call.
  create_in_app_message: { needs: [write("posts")], product: "in_app" },
  update_in_app_message: { needs: [write("posts")], product: "in_app" },
  // A live or scheduled survey also needs Publish & send; the API refuses that per call.
  create_nps_survey: { needs: [write("posts")], product: "nps" },
  update_nps_survey: { needs: [write("posts")], product: "nps" },
  get_nps: { needs: [read("analytics")], product: "nps" },
  list_nps_answers: { needs: [read("people")], product: "nps" },
  get_post_stats: { needs: [read("analytics")] },
  get_overview: { needs: [read("analytics")] },
  get_post_performance: { needs: [read("analytics")] },
  get_post_status_summary: { needs: [read("analytics")] },
  list_feedback: { needs: [read("analytics"), read("people")] },
  list_activities: { needs: [read("people")] },
  list_opens: { needs: [read("people")] },
  list_segments: { needs: [read("people")] },
  list_external_users: { needs: [read("people")] },
  get_external_user: { needs: [read("people")] },
  import_external_users: { needs: [write("people")] },
  save_segment: { needs: [write("people")] },
  list_feature_requests: { needs: [read("feedback")], product: "feature_requests" },
  get_feature_request: { needs: [read("feedback")], product: "feature_requests" },
  create_feature_request: { needs: [write("feedback")], product: "feature_requests" },
  update_feature_request: { needs: [write("feedback")], product: "feature_requests" },
  comment_feature_request: { needs: [write("feedback")], product: "feature_requests" },
  reply_feature_request: { needs: [write("feedback"), write("publish")], product: "feature_requests" },
  merge_feature_requests: { needs: [write("feedback")], product: "feature_requests" },
  list_roadmap: { needs: [read("feedback")], product: "roadmap" },
  create_roadmap_item: { needs: [write("feedback")], product: "roadmap" },
  update_roadmap_item: { needs: [write("feedback")], product: "roadmap" },
  create_roadmap_status: { needs: [write("feedback")], product: "roadmap" },
  list_kb_folders: { needs: [read("kb")], product: "knowledge_base" },
  list_articles: { needs: [read("kb")], product: "knowledge_base" },
  get_article: { needs: [read("kb")], product: "knowledge_base" },
  save_kb_folder: { needs: [write("kb")], product: "knowledge_base" },
  create_article: { needs: [write("kb")], product: "knowledge_base" },
  update_article: { needs: [write("kb")], product: "knowledge_base" },
  publish_article: { needs: [write("kb"), write("publish")], product: "knowledge_base" },
  // publish: true also needs Publish & send; the API refuses that per call, before anything is written.
  import_articles: { needs: [write("kb")], product: "knowledge_base" },
};

const PRODUCT_NAMES: Record<string, string> = {
  in_app: "In-app Notifications",
  nps: "NPS surveys",
  feature_requests: "Feature Requests",
  roadmap: "Roadmap",
  knowledge_base: "the Knowledge Base",
};

const RANK: Record<string, number> = { none: 0, read: 1, write: 2 };

/**
 * Why this connection cannot use the tool, as a sentence for the model, or null
 * when it can. Null too when the summary is unknown or the tool is not ours.
 */
export function hiddenReason(tool: string, summary: AccessSummary | null): string | null {
  // Own keys only: the name comes from the request, and "constructor" or
  // "__proto__" would otherwise find an inherited value.
  const rule = Object.hasOwn(TOOL_NEEDS, tool) ? TOOL_NEEDS[tool] : undefined;
  if (!summary || !rule) return null;

  const missing = rule.needs.filter(([key, level]) => {
    const area = summary.areas.find((a) => a.key === key);
    return (RANK[area?.level ?? "none"] ?? 0) < RANK[level];
  });
  if (missing.length) {
    const names = missing.map(([key, level]) => {
      const name = summary.areas.find((a) => a.key === key)?.name ?? key;
      return level === "write" && key !== "publish" ? `the ${name} permission with write` : `the ${name} permission`;
    });
    return `This connection cannot use ${tool}. It needs ${names.join(" and ")}.`;
  }

  if (rule.product && !summary.products.includes(rule.product)) {
    const product = PRODUCT_NAMES[rule.product] ?? rule.product;
    return `This connection cannot use ${tool}. None of the workspaces it reaches has ${product}.`;
  }
  return null;
}

/** The tools to list for this connection: all of them when the summary is unknown. */
export function allowedTools(tools: AnyToolDefinition[], summary: AccessSummary | null): AnyToolDefinition[] {
  return tools.filter((tool) => hiddenReason(tool.name, summary) === null);
}

const SUMMARY = "apiAccessSummary { areas { key name level } products }";

/**
 * Checks the credential and reads its summary in one request. When the summary
 * cannot be read (an older API, an error in it), the check runs alone and the
 * summary is null, so every tool is listed as before. Auth, rate limit and
 * network failures are thrown as they are.
 */
export async function fetchAccess(client: AnnouncekitClient): Promise<{ userId: string | null; summary: AccessSummary | null }> {
  try {
    const data = await client.graphql<{ me: { id: string } | null; apiAccessSummary: AccessSummary | null }>(
      `query { me { id } ${SUMMARY} }`
    );
    return { userId: data.me ? String(data.me.id) : null, summary: data.apiAccessSummary ?? null };
  } catch (err) {
    if (err instanceof AuthError || err instanceof RateLimitError || err instanceof UnreachableError) throw err;
    const data = await client.graphql<{ me: { id: string } | null }>("query { me { id } }");
    return { userId: data.me ? String(data.me.id) : null, summary: null };
  }
}
