/**
 * list_kb_folders — The Knowledge Base folder tree: top-level folders in their
 * dashboard order, each with its subfolders.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { KB_FOLDER_FIELDS, type KbFolderRecord, pickLocale } from "./kbCommon.js";

export default defineTool({
  name: "list_kb_folders",
  title: "List Knowledge Base Folders",
  description:
    "Lists the Knowledge Base folders of a workspace as a tree: top-level folders in their dashboard order, each " +
    "with its subfolders (two levels at most). Each folder has id, name and description in the default language, " +
    "parent_folder_id and articles_count (drafts and published, not archived). Use the ids as folder_id in list_articles.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
  },
  handler: async ({ project_id }, { client }) => {
    const data = await client.graphql<{ project: { locale: string }; knowledgeBaseFolders: KbFolderRecord[] }>(
      `query ListKbFolders($project_id: ID!) {
         project(project_id: $project_id) { locale }
         ${KB_FOLDER_FIELDS}
       }`,
      { project_id },
    );
    const locale = data.project.locale;
    const sorted = [...data.knowledgeBaseFolders].sort((a, b) => a.sort_index - b.sort_index);
    const shape = (f: KbFolderRecord) => {
      const c = pickLocale(f.contents, locale);
      return {
        id: String(f.id),
        name: c?.name ?? "",
        description: c?.description || null,
        parent_folder_id: f.parent_folder_id == null ? null : String(f.parent_folder_id),
        articles_count: f.articles_count,
      };
    };
    const folders = sorted
      .filter((f) => f.parent_folder_id == null)
      .map((f) => ({
        ...shape(f),
        subfolders: sorted.filter((s) => String(s.parent_folder_id) === String(f.id)).map(shape),
      }));
    return { default_locale: locale, count: sorted.length, folders };
  },
});
