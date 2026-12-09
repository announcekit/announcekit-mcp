/**
 * audienceFilter.ts — Audience conditions as the API's filter tree (ANN-2192).
 *
 * The API filters people with a nested array: ["and", …], ["or", …] and leaves
 * such as ["equal", field, value] or ["isnull", field], every value a string.
 * The tools take readable conditions, {field, operator, value}, grouped as
 * {all: […]} / {any: […]}, and build the tree here. A saved segment's tree is
 * read back into the same shape for list_segments.
 */

import { z } from "zod";
import type { AnnouncekitClient } from "../client/announcekitClient.js";
import { ValidationError } from "../core/errors.js";
import { parseFilter } from "./widgetTargeting.js";

const OPERATORS: Record<string, string> = {
  equals: "equal",
  "not equals": "notequal",
  contains: "contains",
  "not contains": "notcontains",
  "starts with": "startswith",
  "ends with": "endswith",
  "is set": "isnotnull",
  "is not set": "isnull",
  greater: "greater",
  lesser: "lesser",
};
const OPERATOR_NAMES = Object.keys(OPERATORS);
const NAME_OF = Object.fromEntries(Object.entries(OPERATORS).map(([name, op]) => [op, name]));
export const OPERATOR_LIST = OPERATOR_NAMES.join(", ");

// Audience page filters: they add heavy queries, and a saved segment with them never matches in email delivery.
const AUDIENCE_ONLY = ["$stage", "$type", "$subscription", "$channel", "$imported", "$opened", "$read_email", "$acted", "$nps"];
const DATE_FIELDS = ["seen_at", "created_at"];

export const conditionSchema = z.object({
  field: z
    .string()
    .describe(
      "A field name from list_segments (segment_fields), or a built-in one: user_id, user_name, user_email, seen_at, created_at, $country, $locale, $os"
    ),
  operator: z.string().describe(`One of: ${OPERATOR_LIST}`),
  value: z
    .union([z.string(), z.number(), z.boolean()])
    .optional()
    .describe(
      "The value to compare with; not used by 'is set' / 'is not set'. For seen_at and created_at a number of days: lesser 30 = within the last 30 days, greater 30 = more than 30 days ago."
    ),
});
export type Condition = z.infer<typeof conditionSchema>;

const groupOf = <T extends z.ZodType>(item: T) =>
  z.strictObject({ all: z.array(item).optional(), any: z.array(item).optional() });

/** A saved segment's rules: one all/any group of conditions and all/any groups of conditions (two levels). */
export const rulesSchema = groupOf(z.union([conditionSchema, groupOf(conditionSchema)])).describe(
  "{all: [...]} (every item holds) or {any: [...]} (at least one holds). An item is a condition " +
    "{field, operator, value} or one more group of conditions, e.g. {all: [{field: 'plan', operator: 'equals', value: 'pro'}, " +
    "{any: [{field: '$country', operator: 'equals', value: 'DE'}, {field: '$country', operator: 'equals', value: 'AT'}]}]}. Two levels at most."
);
export type Rules = z.infer<typeof rulesSchema>;
type Group = { all?: unknown[]; any?: unknown[] };

function isCondition(item: unknown): item is Condition {
  return typeof item === "object" && item !== null && "field" in item;
}

/**
 * One condition as a leaf of the tree; `path` names it in a refusal.
 * `wholeDays`: a saved segment takes whole days only, as the dashboard saves them.
 */
export function conditionNode(c: Condition, path: string, wholeDays = false): string[] {
  const field = c.field.trim();
  if (!field) throw new ValidationError(`${path}.field is empty. Use a field name from list_segments.`);
  if (AUDIENCE_ONLY.includes(field)) {
    throw new ValidationError(`${path}: ${field} is an Audience page filter and cannot be used here. Use a field from list_segments.`);
  }
  const op = OPERATORS[c.operator.trim().toLowerCase().replace(/[_-]+/g, " ")];
  if (!op) throw new ValidationError(`${path}.operator "${c.operator}" is not known. Use one of: ${OPERATOR_LIST}.`);
  if (op === "isnull" || op === "isnotnull") return [op, field];

  const value = c.value === undefined ? "" : String(c.value);
  if (c.value === undefined || (!value.trim() && op !== "equal" && op !== "notequal")) {
    throw new ValidationError(`${path} needs a value for "${NAME_OF[op]}".`);
  }
  if (DATE_FIELDS.includes(field) && (op === "greater" || op === "lesser") && !/^\d+(\.\d+)?$/.test(value.trim())) {
    throw new ValidationError(`${path}: ${field} with greater / lesser takes a number of days (lesser 30 = within the last 30 days).`);
  }
  if (wholeDays && DATE_FIELDS.includes(field) && (op === "greater" || op === "lesser") && !/^\d+$/.test(value.trim())) {
    throw new ValidationError(`${path}: a saved segment takes whole days for ${field} (for example 30, not ${value.trim()}).`);
  }
  return [op, field, value];
}

function groupNode(group: Group, path: string, nested: boolean): unknown[] {
  const keys = (["all", "any"] as const).filter((k) => group[k] !== undefined);
  if (keys.length !== 1) throw new ValidationError(`${path} must have either all or any.`);
  const key = keys[0];
  const items = group[key] ?? [];
  if (!items.length) throw new ValidationError(`${path}.${key} is empty.`);
  const nodes = items.map((item, i) => {
    const at = `${path}.${key}[${i}]`;
    if (isCondition(item)) return conditionNode(item, at, true);
    if (nested) throw new ValidationError(`${at}: rules support two levels of groups at most.`);
    return groupNode(item as Group, at, true);
  });
  return [key === "all" ? "and" : "or", ...nodes];
}

/** A saved segment's rules as the API's tree. */
export function rulesTree(rules: Rules): unknown[] {
  return groupNode(rules, "rules", false);
}

/** The dashboard's Audience search box: name or email contains the text, or the user id is it. */
export function searchNode(text: string): unknown[] | null {
  const s = text.trim();
  return s ? ["or", ["contains", "user_name", s], ["contains", "user_email", s], ["equal", "user_id", s]] : null;
}

function conditionOf(node: unknown): Condition | null {
  if (!Array.isArray(node) || typeof node[1] !== "string") return null;
  const [op, field, value] = node as [string, string, unknown];
  const operator = NAME_OF[op];
  if (!operator) return null;
  if (op === "isnull" || op === "isnotnull") return node.length === 2 ? { field, operator } : null;
  return node.length === 3 && typeof value === "string" ? { field, operator, value } : null;
}

function groupOfTree(node: unknown[], nested: boolean): Group | null {
  const items: unknown[] = [];
  for (const child of node.slice(1)) {
    const isGroup = Array.isArray(child) && (child[0] === "and" || child[0] === "or");
    const item = isGroup ? (nested ? null : groupOfTree(child as unknown[], true)) : conditionOf(child);
    if (!item) return null;
    items.push(item);
  }
  return node[0] === "and" ? { all: items } : { any: items };
}

/** A stored tree as all/any conditions, or null when it has a shape the conditions cannot express. */
export function treeRules(tree: unknown): Group | null {
  if (tree === null) return { all: [] };
  if (!Array.isArray(tree)) return null;
  if (tree[0] === "and" || tree[0] === "or") return groupOfTree(tree, false);
  const single = conditionOf(tree);
  return single ? { all: [single] } : null;
}

export interface SegmentProfile {
  title: string;
  rules: unknown;
}

export async function segmentProfiles(client: AnnouncekitClient, project_id: string): Promise<SegmentProfile[]> {
  const data = await client.graphql<{ segmentProfiles: SegmentProfile[] }>(
    `query SegmentProfiles($project_id: ID!) { segmentProfiles(project_id: $project_id) { title rules } }`,
    { project_id }
  );
  return data.segmentProfiles;
}

/** A saved segment's tree (a profile stores {filter} or, from older clients, the bare array). */
export function profileTree(profile: SegmentProfile): unknown {
  return parseFilter(profile.rules);
}

export function titleList(profiles: SegmentProfile[]): string {
  return profiles.length ? `Saved segments: ${profiles.map((p) => `"${p.title}"`).join(", ")}.` : "This project has no saved segments.";
}
