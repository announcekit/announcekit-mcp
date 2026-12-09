/**
 * kbCommon.ts — Shared pieces of the Knowledge Base tools: an article's status,
 * the default-language pick for articles and folders, the folder tree, and the
 * article's addresses (dashboard editor and public page).
 */

import type { AnnouncekitClient } from "../client/announcekitClient.js";
import { ApiError, RateLimitError, UnreachableError } from "../core/errors.js";
import { loadConfig } from "../config.js";

export type KbStatus = "draft" | "scheduled" | "published" | "archived";

export interface KbFolderRecord {
  id: string;
  parent_folder_id: string | null;
  sort_index: number;
  articles_count: number;
  contents: Array<{ locale_id: string; name: string; description: string | null }>;
}

/** The folder fields every KB tool reads, with `project { locale }` for the default language. */
export const KB_FOLDER_FIELDS =
  "knowledgeBaseFolders(project_id: $project_id) { id parent_folder_id sort_index articles_count contents { locale_id name description } }";

export function kbStatus(a: { is_draft: boolean; is_archived: boolean; publish_at?: string | null }): KbStatus {
  if (a.is_archived) return "archived";
  if (!a.is_draft) return "published";
  return a.publish_at ? "scheduled" : "draft";
}

/** The content in the default language, else the first one. */
export function pickLocale<T extends { locale_id: string }>(contents: T[], locale: string): T | undefined {
  return contents.find((c) => c.locale_id === locale) ?? contents[0];
}

/** Folder id → its default-language name. */
export function folderNames(folders: KbFolderRecord[], locale: string): Map<string, string> {
  return new Map(folders.map((f) => [String(f.id), pickLocale(f.contents, locale)?.name ?? ""]));
}

export function folderRef(id: string | null, names: Map<string, string>): { id: string; name: string } | null {
  if (id == null) return null;
  return { id: String(id), name: names.get(String(id)) ?? "" };
}

export function kbEditUrl(article_id: string): string {
  return `${loadConfig().apiBaseUrl.replace(/\/+$/, "")}/dashboard/knowledge-base/${article_id}/edit`;
}

/**
 * The public base address of the workspace's Knowledge Base: the first enabled
 * portal with the modern layout (the only layout that shows it). Null when there
 * is none, or when the credential may not read portals (Setup read).
 */
export async function kbPortalBase(client: AnnouncekitClient, project_id: string): Promise<string | null> {
  try {
    const { feeds } = await client.graphql<{
      feeds: Array<{ url: string; is_disabled: boolean; theme: Record<string, unknown> | string | null }>;
    }>(`query KbPortals($project_id: ID!) { feeds(project_id: $project_id) { url is_disabled theme } }`, {
      project_id,
    });
    for (const f of feeds) {
      const theme = (typeof f.theme === "string" ? JSON.parse(f.theme) : f.theme) as
        | { layout?: { layout_mode?: string } }
        | null;
      if (!f.is_disabled && theme?.layout?.layout_mode === "modern" && f.url) return f.url.replace(/\/+$/, "");
    }
    return null;
  } catch (err) {
    // A refusal (no Setup read) only drops the public address; limits and outages are real failures.
    if (err instanceof ApiError && !(err instanceof RateLimitError) && !(err instanceof UnreachableError)) return null;
    throw err;
  }
}

/** The public page of a published, not archived article. */
export function kbPublicUrl(base: string | null, a: { is_draft: boolean; is_archived: boolean; slug: string }): string | null {
  return base && !a.is_draft && !a.is_archived ? `${base}/knowledge-base/${a.slug}` : null;
}

export interface SavedKbArticle {
  id: string;
  folder_id: string | null;
  is_draft: boolean;
  is_archived: boolean;
  publish_at: string | null;
  published_at: string | null;
  slug: string;
  custom_slug: string | null;
  labels: Array<{ id: string; name: string }>;
  contents: Array<{ locale_id: string; title: string }>;
}

/**
 * The article save every KB write tool sends. A variable left out of the
 * request leaves that field as stored; an explicit null clears it.
 */
export const SAVE_KB_ARTICLE_MUTATION = `mutation SaveKbArticle(
    $project_id: ID!, $partial: Boolean, $article_id: ID, $folder_id: ID, $is_draft: Boolean, $slug: String,
    $seo_title: String, $seo_description: String, $publish_at: Date, $is_archived: Boolean, $label_ids: [ID!],
    $contents: [KnowledgeBaseArticleContentInput!]
  ) {
    saveKnowledgeBaseArticle(
      project_id: $project_id, partial: $partial, article_id: $article_id, folder_id: $folder_id,
      is_draft: $is_draft, slug: $slug, seo_title: $seo_title, seo_description: $seo_description,
      publish_at: $publish_at, is_archived: $is_archived, label_ids: $label_ids, contents: $contents
    ) {
      id folder_id is_draft is_archived publish_at published_at slug custom_slug
      labels { id name }
      contents { locale_id title }
    }
  }`;

/** What the write tools answer about a saved article. */
export function kbArticleResult(a: SavedKbArticle, locale: string) {
  return {
    id: String(a.id),
    title: pickLocale(a.contents, locale)?.title ?? "",
    languages: a.contents.map((c) => c.locale_id),
    status: kbStatus(a),
    folder_id: a.folder_id == null ? null : String(a.folder_id),
    labels: a.labels.map((l) => ({ id: String(l.id), name: l.name })),
    slug: a.slug,
    publish_at: a.publish_at,
    published_at: a.published_at,
    edit_url: kbEditUrl(String(a.id)),
  };
}
