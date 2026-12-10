// The README names every tool once, names no tool that does not exist, and its counts match the code. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { allTools } from "../src/tools/index.js";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const names = allTools.map((t) => t.name);
const readNames = allTools.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name);
const writeNames = allTools.filter((t) => t.annotations?.readOnlyHint !== true).map((t) => t.name);

/** The backticked names of a `**Label (N):**` list, up to the next blank line, and its N. */
function list(label: RegExp): { count: number; names: string[] } {
  const m = readme.match(new RegExp(`\\*\\*${label.source}[^(\\n]*\\((\\d+)\\):\\*\\*([\\s\\S]*?)\\n\\s*\\n`));
  assert.ok(m, `README has no ${label.source} (N) list`);
  return { count: Number(m[1]), names: [...m[2].matchAll(/`([a-z_]+)`/g)].map((x) => x[1]) };
}

const sorted = (xs: string[]) => [...xs].sort();

test("the Tools heading counts every tool", () => {
  const m = readme.match(/^## Tools \((\d+)\)$/m);
  assert.ok(m, "README has no '## Tools (N)' heading");
  assert.equal(Number(m[1]), allTools.length);
});

test("the Read list is exactly the read-only tools, each once", () => {
  const { count, names: listed } = list(/Read/);
  assert.equal(count, readNames.length);
  assert.deepEqual(sorted(listed), sorted(readNames));
});

test("the Write list is exactly the other tools, each once", () => {
  const { count, names: listed } = list(/Write/);
  assert.equal(count, writeNames.length);
  assert.deepEqual(sorted(listed), sorted(writeNames));
});

test("every tool-like name in the README is a real tool", () => {
  const verbs = "list|get|create|update|save|publish|schedule|import|merge|reply|comment|duplicate|archive|unarchive|prepare|delete|remove";
  const found = new Set([...readme.matchAll(new RegExp(`\`((?:${verbs})_[a-z_]+)\``, "g"))].map((m) => m[1]));
  // Parameters such as `duplicate_id` or `publish_at` look like tool names too.
  const params = new Set(allTools.flatMap((t) => Object.keys(t.inputSchema ?? {})));
  const unknown = [...found].filter((n) => !names.includes(n) && !params.has(n));
  assert.deepEqual(unknown, [], `README names tools that do not exist: ${unknown.join(", ")}`);
  const missing = names.filter((n) => !found.has(n));
  assert.deepEqual(missing, [], `README does not name: ${missing.join(", ")}`);
});
