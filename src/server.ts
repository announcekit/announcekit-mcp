/**
 * server.ts — Shared MCP server factory.
 *
 * Both entry points (stdio for npm/local, HTTP for hosted) build their server
 * the same way: take a ToolContext (which holds the API client) and register
 * all tools. Only the TRANSPORT and HOW the client is created differ per entry.
 */

import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

import type { ToolContext } from "./core/tool.js";
import { registerTools } from "./core/registry.js";
import { type AccessSummary, allowedTools, hiddenReason } from "./core/toolAccess.js";
import { allTools } from "./tools/index.js";
import { registerPrompts } from "./prompts/index.js";

// The version lives in package.json only (server.json for the MCP Registry
// repeats it). package.json sits one level above both src/ and dist/.
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

export const SERVER_INFO = { name: "announcekit-mcp", version };
export const TOOL_COUNT = allTools.length;

// Sent to the client at initialize — guides the model so non-technical users get
// good results from plain requests.
const INSTRUCTIONS = [
  "AnnounceKit manages a product's changelog / release notes, feedback and roadmap.",
  "Before acting on posts, feedback or the roadmap, resolve the project: call",
  "list_projects first and, if it's unclear which project the user means, ask — then",
  "pass that project_id. Then call get_workspace once, before writing or publishing,",
  "and respect what it returns: read_only, the enabled languages and the plan",
  "capabilities. New posts are created as DRAFTS; publishing is a separate,",
  "explicit step (publish_post / schedule_post) — never publish unless the user",
  "clearly asks. An email to subscribers cannot be taken back: before passing",
  "email_subscribers: true, run the same call with dry_run: true, tell the user how",
  "many subscribers it reaches, and send only after they agree.",
  "This server never deletes anything; deletions are done in the",
  "AnnounceKit dashboard. To take a post down, archive it instead (archive_post);",
  "unarchive_post brings it back as a draft.",
  "Images in posts: an <img> with a public URL in a body, and cover_image_url, are",
  "copied into AnnounceKit when the post is saved; a file on the user's computer is",
  "uploaded with prepare_image_upload (clients that can run commands). A picture that",
  "exists only as an attachment in this chat cannot be passed to a tool: never say it",
  "was added. Tell the user to give a public URL of it, to upload the file with",
  "prepare_image_upload, or to open the post's edit_url (in every post tool result)",
  "and drop the picture into the editor, and give them that link.",
].join(" ");

/** Registers the tools this connection may use: all of them when its access summary is unknown (ANN-2176). */
export function buildServer(ctx: ToolContext, summary: AccessSummary | null = null): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, allowedTools(allTools, summary), ctx);
  registerPrompts(server);
  return server;
}

/**
 * Connects the server to its transport. A call to one of our tools that this
 * connection does not list is answered with the missing permission or product,
 * where the SDK would answer "Tool ... not found".
 */
export async function connectServer(server: McpServer, transport: Transport, summary: AccessSummary | null): Promise<void> {
  await server.connect(transport);
  const dispatch = transport.onmessage;
  if (!summary || !dispatch) return;

  transport.onmessage = (message, extra) => {
    const call = message as { id?: string | number; method?: string; params?: { name?: unknown } };
    const reason =
      call.method === "tools/call" && typeof call.params?.name === "string" ? hiddenReason(call.params.name, summary) : null;
    if (reason === null || call.id === undefined) {
      dispatch(message, extra);
      return;
    }
    const result = { content: [{ type: "text" as const, text: reason }], isError: true };
    void transport.send({ jsonrpc: "2.0", id: call.id, result }, { relatedRequestId: call.id });
  };
}
