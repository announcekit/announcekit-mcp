// Feature request and roadmap updates must keep what they were not given. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import updateFeatureRequest from "../src/tools/updateFeatureRequest.js";
import updateRoadmapItem from "../src/tools/updateRoadmapItem.js";
import createRoadmapItem from "../src/tools/createRoadmapItem.js";

const request = {
  id: "11",
  title: "Dark mode",
  summary: "English text",
  is_approved: false,
  is_archived: false,
  is_internal: false,
  issue_id: "7",
  labels: [{ label_id: "3" }, { label_id: "4" }],
  contents: [
    { locale_id: "en", title: "Dark mode", summary: "English text" },
    { locale_id: "de", title: "Dunkelmodus", summary: "German text" },
  ],
};
const item = { id: "7", status_id: "100", title: "Item", summary: "Text", due_at: "2026-12-31T00:00:00.000Z", sort_index: 2, labels: [{ label_id: "9" }] };
const columns = {
  statuses: [{ id: "100" }, { id: "200" }],
  issues: {
    list: [
      { id: "7", status_id: "100", sort_index: 2 },
      { id: "8", status_id: "200", sort_index: 0 },
      { id: "10", status_id: "200", sort_index: 5 },
    ],
  },
};

/** Answers by operation name and records each call's variables as JSON sends them (undefined dropped). */
function fakeClient(stored: object = request) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const calls: Array<{ op: string; vars: Record<string, any> }> = [];
  const client = {
    async graphql(query: string, variables: Record<string, unknown> = {}) {
      const op = /(?:query|mutation)\s+(\w+)/.exec(query)![1];
      const vars = JSON.parse(JSON.stringify(variables));
      calls.push({ op, vars });
      const labels = () => vars.labels.map((label_id: string) => ({ label_id }));
      switch (op) {
        case "ProjectLocales":
          return { project: { locale: "en", locales: [{ locale_id: "en" }, { locale_id: "de" }] } };
        case "StoredFeatureRequest":
          return { featureRequest: structuredClone(stored) };
        case "RoadmapItemExists":
          return { issue: { id: vars.issue_id } };
        case "UpdateFeatureRequest":
          return { saveFeatureRequest: { ...stored, issue_id: vars.issue_id ?? request.issue_id, labels: labels(), contents: vars.contents } };
        case "StoredIssue":
          return { issue: structuredClone(item) };
        case "RoadmapColumns":
          return structuredClone(columns);
        case "UpdateIssue":
          return { saveIssue: { ...item, ...vars, id: item.id, labels: labels(), status: { id: vars.status_id, name: "Column" } } };
        case "SaveIssue":
          return { saveIssue: { id: "55", title: vars.title, status: { id: vars.status_id, name: "Column" } } };
        default:
          throw new Error(`unexpected ${op}`);
      }
    },
  };
  const sent = (op: string) => calls.filter((c) => c.op === op).map((c) => c.vars);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { client: client as any, ops: () => calls.map((c) => c.op), sent };
}

test("approving a request keeps its labels, both languages and its roadmap link", async () => {
  const { client, sent } = fakeClient();
  await updateFeatureRequest.handler({ project_id: "1", feature_request_id: "11", approved: true }, { client });
  const [vars] = sent("UpdateFeatureRequest");
  assert.equal(vars.feature_request_id, "11");
  assert.equal(vars.is_approved, true);
  assert.deepEqual(vars.labels, ["3", "4"]);
  assert.deepEqual(vars.contents, request.contents);
  // Left out, so the API keeps the stored link and flags.
  assert.equal("issue_id" in vars, false);
  assert.equal("is_archived" in vars, false);
  assert.equal("is_internal" in vars, false);
});

test("a title in the second language changes only that language", async () => {
  const { client, sent } = fakeClient();
  await updateFeatureRequest.handler({ project_id: "1", feature_request_id: "11", title: "Dunkles Design", locale: "DE" }, { client });
  const [vars] = sent("UpdateFeatureRequest");
  assert.deepEqual(vars.contents, [request.contents[0], { ...request.contents[1], title: "Dunkles Design" }]);
  assert.equal(vars.title, "Dark mode");
});

test("a language without a description is sent back without a summary, never null", async () => {
  // The app refuses summary: null in contents. Stored: no default-language row and a German row without a description.
  const stored = { ...request, summary: null, contents: [{ locale_id: "de", title: "Dunkelmodus", summary: null }] };
  const { client, sent } = fakeClient(stored);
  await updateFeatureRequest.handler({ project_id: "1", feature_request_id: "11", approved: true }, { client });
  const [vars] = sent("UpdateFeatureRequest");
  assert.deepEqual(vars.contents, [
    { locale_id: "en", title: "Dark mode" },
    { locale_id: "de", title: "Dunkelmodus" },
  ]);
  assert.equal(vars.summary, null);
});

test("a new language gets no summary key unless one is sent", async () => {
  const { client, sent } = fakeClient({ ...request, contents: [request.contents[0]] });
  await updateFeatureRequest.handler({ project_id: "1", feature_request_id: "11", title: "Dunkelmodus", locale: "de" }, { client });
  assert.deepEqual(sent("UpdateFeatureRequest")[0].contents, [request.contents[0], { locale_id: "de", title: "Dunkelmodus" }]);
});

test("a roadmap link is checked before the save and read back", async () => {
  const { client, ops, sent } = fakeClient();
  const result = await updateFeatureRequest.handler({ project_id: "1", feature_request_id: "11", roadmap_item_id: "8" }, { client });
  assert.ok(ops().indexOf("RoadmapItemExists") < ops().indexOf("UpdateFeatureRequest"));
  assert.equal(sent("UpdateFeatureRequest")[0].issue_id, "8");
  assert.equal((result as { feature_request: { roadmap_item_id: string } }).feature_request.roadmap_item_id, "8");
});

test("a move to another column goes after its last item and keeps the rest", async () => {
  const { client, sent } = fakeClient();
  await updateRoadmapItem.handler({ project_id: "1", roadmap_item_id: "7", status_id: "200" }, { client });
  assert.deepEqual(sent("UpdateIssue")[0], { project_id: "1", issue_id: "7", status_id: "200", title: "Item", labels: ["9"], sort_index: 6 });
});

test("due_at null clears the date and keeps the position", async () => {
  const { client, sent } = fakeClient();
  await updateRoadmapItem.handler({ project_id: "1", roadmap_item_id: "7", due_at: null }, { client });
  assert.deepEqual(sent("UpdateIssue")[0], {
    project_id: "1",
    issue_id: "7",
    status_id: "100",
    title: "Item",
    due_at: null,
    labels: ["9"],
    sort_index: 2,
  });
});

test("create_roadmap_item with feature_request_id creates the item, then links the whole request", async () => {
  const { client, ops, sent } = fakeClient();
  await createRoadmapItem.handler({ project_id: "1", status_id: "100", title: "New item", feature_request_id: "11" }, { client });
  assert.ok(ops().indexOf("StoredFeatureRequest") < ops().indexOf("SaveIssue"));
  assert.ok(ops().indexOf("SaveIssue") < ops().indexOf("UpdateFeatureRequest"));
  const [link] = sent("UpdateFeatureRequest");
  assert.equal(link.issue_id, "55");
  assert.deepEqual(link.labels, ["3", "4"]);
  assert.deepEqual(link.contents, request.contents);
});
