/**
 * tool.ts — The TOOL CONTRACT.
 *
 * Every tool conforms to this shape. The goal: when writing a tool you only
 * think about "what it does"; the MCP protocol, validation, and error handling
 * are the registry's job.
 *
 * Type magic: we INFER the handler's argument type from inputSchema. So writing
 * `inputSchema: { project_id: z.string() }` makes `args.project_id` typed as a
 * string inside the handler. Misspell a field and TS will complain.
 */

import type { z } from "zod";
import type { AnnouncekitClient } from "../client/announcekitClient.js";

/** A tool's parameters: field name → zod schema. */
export type ZodRawShape = Record<string, z.ZodType>;

/** Dependencies available to a tool. */
export interface ToolContext {
  client: AnnouncekitClient;
  /**
   * Who is calling, added to each tool-call log line (hosted HTTP entry only).
   * Never put the token, argument values or emails here.
   */
  log?: { user_id?: string; client?: string; protocol?: string };
}

/** What a handler may return: plain text or an object that becomes JSON. */
export type ToolResult = string | Record<string, unknown> | unknown[];

export interface ToolDefinition<Shape extends ZodRawShape = ZodRawShape> {
  /** Name the model calls, e.g. "list_posts". Prefer snake_case. */
  name: string;
  /** Human-readable title (shown in the client UI). */
  title: string;
  /** The DESCRIPTION the model uses to decide "when should I call this". Critical. */
  description: string;
  /** Parameter schema (zod). The MCP SDK validates arguments with it. */
  inputSchema: Shape;
  /**
   * MCP tool hints, required on every tool and sent to clients as is:
   *  - readOnlyHint: true only if the tool changes nothing.
   *  - destructiveHint: true if it can change or overwrite something that
   *    already exists; false only if it can only add.
   *  - openWorldHint: true if the effect can be seen or received outside the
   *    workspace's team (public changelog or widget, public feedback/roadmap
   *    pages, an email).
   *  - idempotentHint (optional): true if repeating the call with the same
   *    arguments has no further effect.
   */
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint?: boolean; openWorldHint: boolean };
  /** The actual work. Receives validated arguments and the context. */
  handler: (args: z.infer<z.ZodObject<Shape>>, ctx: ToolContext) => Promise<ToolResult>;
}

/**
 * Use this when defining a tool. Its only job is to trigger type inference:
 * `export default defineTool({ ... })`.
 */
export function defineTool<Shape extends ZodRawShape>(def: ToolDefinition<Shape>): ToolDefinition<Shape> {
  return def;
}

/**
 * A shape-agnostic common type for the registry/collection.
 *
 * We deliberately use `any` here: each tool has a different inputSchema (and
 * therefore a different handler argument type). Collecting them into a single
 * array (`allTools`) triggers a type error due to function-parameter
 * contravariance. Type safety is already enforced at each tool's own
 * defineTool() call; `any` at the collection level is the practical, safe choice.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyToolDefinition = ToolDefinition<any>;
