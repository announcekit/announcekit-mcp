/**
 * save_kb_folder — Creates, renames or moves a Knowledge Base folder.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import { KB_FOLDER_FIELDS, type KbFolderRecord, pickLocale } from "./kbCommon.js";

export default defineTool({
  name: "save_kb_folder",
  title: "Save Knowledge Base Folder",
  description:
    "Creates a Knowledge Base folder (leave out folder_id), or renames or moves one (give folder_id). name and " +
    "description are in the workspace's default language; the folder's other languages are kept. Folders are two " +
    'levels deep at most: parent_folder_id is a top-level folder, or "none" to make it top-level. Use the id in ' +
    "create_article or update_article folder_id.",
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    folder_id: z.string().optional().describe("The folder to change (from list_kb_folders); leave out to create one"),
    name: z.string().optional().describe("Folder name; required when creating"),
    description: z.string().optional().describe('Folder description; "" clears it'),
    parent_folder_id: z
      .string()
      .optional()
      .describe('Put the folder under this top-level folder; "none" makes it top-level. Leave out to keep it where it is.'),
  },
  handler: async (args, { client }) => {
    const data = await client.graphql<{ project: { locale: string }; knowledgeBaseFolders: KbFolderRecord[] }>(
      `query KbFolders($project_id: ID!) {
         project(project_id: $project_id) { locale }
         ${KB_FOLDER_FIELDS}
       }`,
      { project_id: args.project_id },
    );
    const locale = data.project.locale;

    let contents: Array<{ locale_id: string; name: string; description: string | null }>;
    if (args.folder_id === undefined) {
      if (!args.name?.trim()) throw new ValidationError("name is required to create a folder.");
      contents = [{ locale_id: locale, name: args.name, description: args.description ?? null }];
    } else {
      const folder = data.knowledgeBaseFolders.find((f) => String(f.id) === String(args.folder_id));
      if (!folder) throw new ValidationError(`Folder ${args.folder_id} was not found: use list_kb_folders for the ids.`);
      if (args.name === undefined && args.description === undefined && args.parent_folder_id === undefined) {
        throw new ValidationError("Nothing to change: send name, description or parent_folder_id.");
      }
      // The app replaces every language of a folder, so send back the stored ones and change only the default.
      const current = pickLocale(folder.contents, locale);
      contents = [
        ...folder.contents
          .filter((c) => c.locale_id !== locale)
          .map((c) => ({ locale_id: c.locale_id, name: c.name, description: c.description })),
        {
          locale_id: locale,
          name: args.name ?? current?.name ?? "",
          description: args.description !== undefined ? args.description : (current?.description ?? null),
        },
      ];
    }

    const vars: Record<string, unknown> = { project_id: args.project_id, contents };
    if (args.folder_id !== undefined) vars.folder_id = args.folder_id;
    if (args.parent_folder_id !== undefined) {
      vars.parent_folder_id = args.parent_folder_id === "none" ? null : args.parent_folder_id;
    }

    const saved = await client.graphql<{ saveKnowledgeBaseFolder: KbFolderRecord }>(
      `mutation SaveKbFolder($project_id: ID!, $folder_id: ID, $parent_folder_id: ID,
                             $contents: [KnowledgeBaseFolderContentInput!]!) {
         saveKnowledgeBaseFolder(project_id: $project_id, folder_id: $folder_id,
                                 parent_folder_id: $parent_folder_id, contents: $contents) {
           id parent_folder_id sort_index articles_count contents { locale_id name description }
         }
       }`,
      vars,
    );
    const f = saved.saveKnowledgeBaseFolder;
    const c = pickLocale(f.contents, locale);
    return {
      saved: true,
      created: args.folder_id === undefined,
      folder: {
        id: String(f.id),
        name: c?.name ?? "",
        description: c?.description || null,
        parent_folder_id: f.parent_folder_id == null ? null : String(f.parent_folder_id),
        articles_count: f.articles_count,
        languages: f.contents.map((x) => x.locale_id),
      },
    };
  },
});
