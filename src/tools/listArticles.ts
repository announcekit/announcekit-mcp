/**
 * list_articles — Knowledge Base articles, 20 a page, with the dashboard's
 * filters. Rows carry no bodies: get_article reads one in full.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import { dayInput, hasMore, parseDay } from "./listCommon.js";
import {
  KB_FOLDER_FIELDS,
  type KbFolderRecord,
  folderNames,
  folderRef,
  kbPortalBase,
  kbPublicUrl,
  kbStatus,
  pickLocale,
} from "./kbCommon.js";

interface ArticleRow {
  id: string;
  folder_id: string | null;
  is_draft: boolean;
  is_archived: boolean;
  publish_at: string | null;
  updated_at: string;
  slug: string;
  views_total: number;
  contents: Array<{ locale_id: string; title: string }>;
}

function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

export default defineTool({
  name: "list_articles",
  title: "List Knowledge Base Articles",
  description:
    "Lists Knowledge Base articles in the dashboard's order, 20 a page, with has_more for the next page. " +
    "Filters: folder_id (from list_kb_folders, or \"none\" for articles without a folder), status, label_id, query " +
    "(search in title and text), updated_since and updated_until. Archived articles appear only with status " +
    "\"archived\"; \"draft\" includes scheduled ones, as in the dashboard. Each row: id, title (default language), " +
    "status, folder, updated_at, views and url (the public page, only when published). Bodies are not returned: " +
    "use get_article for one article in full.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    folder_id: z.string().optional().describe('A folder id from list_kb_folders, or "none" for articles without a folder'),
    status: z.enum(["draft", "published", "scheduled", "archived"]).optional().describe("Only articles in this state"),
    label_id: z.string().optional().describe("Only articles with this label (from list_labels)"),
    query: z.string().optional().describe("Search words"),
    updated_since: dayInput("Only articles last updated on or after this day."),
    updated_until: dayInput("Only articles last updated on or before this day."),
    page: z.number().int().min(0).optional().describe("Page number, starting at 0 (default 0)"),
  },
  handler: async (args, { client }) => {
    const since = args.updated_since !== undefined ? parseDay(args.updated_since, "updated_since") : undefined;
    const until = args.updated_until !== undefined ? parseDay(args.updated_until, "updated_until") : undefined;
    if (since && until && since > until) {
      throw new ValidationError(
        `updated_since (${since}) is after updated_until (${until}); give dates as YYYY-MM-DD with updated_since on or before updated_until.`,
      );
    }
    const page = args.page ?? 0;
    const data = await client.graphql<{
      project: { locale: string };
      knowledgeBaseFolders: KbFolderRecord[];
      knowledgeBaseArticles: { list: ArticleRow[]; count: number; page: number; pages: number };
    }>(
      `query ListArticles(
         $project_id: ID!
         $folder_id: ID
         $label_id: ID
         $query: String
         $page: Int
         $status: String
         $updated_from: String
         $updated_to: String
       ) {
         project(project_id: $project_id) { locale }
         ${KB_FOLDER_FIELDS}
         knowledgeBaseArticles(
           project_id: $project_id
           folder_id: $folder_id
           label_id: $label_id
           query: $query
           page: $page
           status: $status
           updated_from: $updated_from
           updated_to: $updated_to
         ) {
           list { id folder_id is_draft is_archived publish_at updated_at slug views_total contents { locale_id title } }
           count page pages
         }
       }`,
      {
        project_id: args.project_id,
        folder_id: args.folder_id,
        label_id: args.label_id,
        query: args.query || undefined,
        page,
        status: args.status,
        updated_from: since ? `${since}T00:00:00.000Z` : undefined,
        // The app's upper bound is exclusive: the start of the next day.
        updated_to: until ? `${nextDay(until)}T00:00:00.000Z` : undefined,
      },
    );
    const locale = data.project.locale;
    const names = folderNames(data.knowledgeBaseFolders, locale);
    const list = data.knowledgeBaseArticles.list;
    const base = list.some((a) => !a.is_draft && !a.is_archived) ? await kbPortalBase(client, args.project_id) : null;
    return {
      articles: list.map((a) => ({
        id: String(a.id),
        title: pickLocale(a.contents, locale)?.title ?? "",
        status: kbStatus(a),
        folder: folderRef(a.folder_id, names),
        updated_at: a.updated_at,
        views: a.views_total,
        url: kbPublicUrl(base, a),
      })),
      count: data.knowledgeBaseArticles.count,
      page: data.knowledgeBaseArticles.page,
      pages: data.knowledgeBaseArticles.pages,
      has_more: hasMore(data.knowledgeBaseArticles.page, data.knowledgeBaseArticles.pages),
    };
  },
});
