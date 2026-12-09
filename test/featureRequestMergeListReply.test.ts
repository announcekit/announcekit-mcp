// Merge id mapping, list filters and reply recipients. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import mergeFeatureRequests from "../src/tools/mergeFeatureRequests.js";
import listFeatureRequests from "../src/tools/listFeatureRequests.js";
import replyFeatureRequest from "../src/tools/replyFeatureRequest.js";
import { ValidationError } from "../src/core/errors.js";

/** Records each call's operation and variables as JSON sends them; answers by operation name. */
function fakeClient() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const calls: Array<{ op: string; vars: Record<string, any> }> = [];
  const client = {
    async graphql(query: string, variables: Record<string, unknown> = {}) {
      const op = /(?:query|mutation)\s+(\w+)/.exec(query)![1];
      calls.push({ op, vars: JSON.parse(JSON.stringify(variables)) });
      switch (op) {
        case "MergeFeatureRequests":
          return { mergeFeatureRequest: true };
        case "ListFeatureRequests":
          return { featureRequests: { count: 0, page: 0, pages: 0, list: [] } };
        case "ReplyFR":
          return { replyFeatureRequest: { id: "11", external_user_id: "5" } };
        case "ReplyFRGroup":
          return { replyFeatureRequestToSubscribers: { id: "11" } };
        default:
          throw new Error(`unexpected ${op}`);
      }
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { client: client as any, calls };
}

test("merge removes duplicate_id and keeps keep_id", async () => {
  const { client, calls } = fakeClient();
  const result = await mergeFeatureRequests.handler({ project_id: "1", keep_id: "20", duplicate_id: "30" }, { client });
  assert.equal(calls.length, 1);
  // The app removes feature_request_id and keeps merged_feature_request_id.
  assert.equal(calls[0].vars.feature_request_id, "30");
  assert.equal(calls[0].vars.merged_feature_request_id, "20");
  assert.deepEqual(result, { merged: true, kept_id: "20", removed_id: "30" });
});

test("merging a request into itself is refused before any request", async () => {
  const { client, calls } = fakeClient();
  await assert.rejects(mergeFeatureRequests.handler({ project_id: "1", keep_id: "20", duplicate_id: " 20 " }, { client }), ValidationError);
  assert.equal(calls.length, 0);
});

test("list filters send the dashboard's query shape", async () => {
  const { client, calls } = fakeClient();
  await listFeatureRequests.handler({ project_id: "1" }, { client });
  // No filters: text present, every flag off, so the app lists everything not archived.
  assert.deepEqual(calls[0].vars.query, {
    text: "",
    labels: [],
    is_internal: false,
    is_public: false,
    is_archived: false,
    in_approvement: false,
    date_from: null,
    date_to: null,
  });

  const flags: Record<string, string> = { pending: "in_approvement", approved: "is_public", internal: "is_internal", archived: "is_archived" };
  for (const [state, flag] of Object.entries(flags)) {
    await listFeatureRequests.handler({ project_id: "1", state: state as "pending" }, { client });
    const q = calls.at(-1)!.vars.query;
    assert.equal(q.text, "");
    for (const f of Object.values(flags)) assert.equal(q[f], f === flag, `${state}: ${f}`);
  }

  await listFeatureRequests.handler(
    { project_id: "1", query: " dark mode ", label_ids: ["3"], since: "2026-11-01", until: "2026-11-30" },
    { client },
  );
  const q = calls.at(-1)!.vars.query;
  assert.equal(q.text, "dark mode");
  assert.deepEqual(q.labels, ["3"]);
  // created_at between the first day 00:00 and the day after the last.
  assert.equal(q.date_from, "2026-11-01T00:00:00.000Z");
  assert.equal(q.date_to, "2026-12-01T00:00:00.000Z");
});

test("reply goes to the author by default and to a group with to", async () => {
  const { client, calls } = fakeClient();
  const base = { project_id: "1", feature_request_id: "11", content: "Shipped", subject: "Done" };
  const author = await replyFeatureRequest.handler(base, { client });
  assert.equal(calls[0].op, "ReplyFR");
  assert.equal(author.sent_to, "author");

  for (const to of ["commentators", "upvoters"] as const) {
    const result = await replyFeatureRequest.handler({ ...base, to }, { client });
    const call = calls.at(-1)!;
    assert.equal(call.op, "ReplyFRGroup");
    assert.equal(call.vars.subscribers, to);
    assert.equal(result.sent_to, to);
  }
});

test("reply without a subject or with more than 3,000 characters is refused by the input schema", () => {
  const schema = z.object(replyFeatureRequest.inputSchema);
  const base = { project_id: "1", feature_request_id: "11", content: "Shipped", subject: "Done" };
  assert.equal(schema.safeParse(base).success, true);
  assert.equal(schema.safeParse({ ...base, subject: undefined }).success, false);
  assert.equal(schema.safeParse({ ...base, subject: "  " }).success, false);
  assert.equal(schema.safeParse({ ...base, content: "" }).success, false);
  assert.equal(schema.safeParse({ ...base, content: "x".repeat(3001) }).success, false);
  assert.equal(schema.safeParse({ ...base, content: "x".repeat(3000) }).success, true);
  assert.equal(schema.safeParse({ ...base, to: "everyone" }).success, false);
});
