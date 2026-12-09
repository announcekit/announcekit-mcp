// The MCP does what the dashboard does, not more (ANN-2198). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import saveLabel from "../src/tools/saveLabel.js";
import listLabels from "../src/tools/listLabels.js";
import createFeatureRequest from "../src/tools/createFeatureRequest.js";
import updateFeatureRequest from "../src/tools/updateFeatureRequest.js";
import updateWidget from "../src/tools/updateWidget.js";
import createRoadmapItem from "../src/tools/createRoadmapItem.js";
import updateRoadmapItem from "../src/tools/updateRoadmapItem.js";
import saveSegment from "../src/tools/saveSegment.js";
import updatePost from "../src/tools/updatePost.js";
import getWorkspace from "../src/tools/getWorkspace.js";
import { conditionNode } from "../src/tools/audienceFilter.js";

type Vars = Record<string, unknown>;
type Answer = (query: string, vars: Vars) => unknown;

/** A client that answers the first matching rule and records every mutation. */
function fakeClient(rules: Array<[RegExp, Answer]>) {
  const writes: Array<{ query: string; vars: Vars }> = [];
  const client = {
    async graphql(query: string, vars: Vars) {
      if (/^\s*mutation/.test(query)) writes.push({ query, vars });
      for (const [re, answer] of rules) if (re.test(query)) return answer(query, vars);
      throw new Error(`unexpected query: ${query.slice(0, 80)}`);
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { client: client as any, writes };
}

const parse = (tool: { inputSchema: Record<string, z.ZodType> }, args: Vars) => z.object(tool.inputSchema).safeParse(args);
const issueMessage = (r: ReturnType<typeof parse>) => (r.success ? "" : r.error.issues.map((i) => i.message).join(" "));

// ---------- save_label / list_labels ----------

function labelClient(stored: unknown, opts: { modular?: boolean; plan?: Record<string, boolean> } = {}) {
  return fakeClient([
    [
      /SaveLabelContext/,
      () => ({
        project: {
          pricing_model: opts.modular ? "modular" : "legacy",
          plan: { hasChangelog: true, hasFeatureRequest: true, hasKnowledgeBase: true, ...opts.plan },
        },
        labels: [{ id: "7", options: stored }],
      }),
    ],
    [/saveLabel\(/, (_q, v) => ({ saveLabel: { id: v.label_id ?? "8", name: v.name, color: v.color } })],
  ]);
}

const postsOnly = { post: true, roadmap: false, feature_request: false, knowledge_base: true };

test("save_label rename without flags keeps every stored option", async () => {
  for (const stored of [postsOnly, JSON.stringify(postsOnly)]) {
    const { client, writes } = labelClient(stored);
    const res = (await saveLabel.handler({ project_id: "1", label_id: "7", name: "Renamed", color: "#ff0000" }, { client })) as any;
    assert.equal(writes.length, 1);
    assert.deepEqual(JSON.parse(String(writes[0].vars.options)), postsOnly);
    assert.equal(writes[0].vars.color, "ff0000");
    assert.deepEqual(res.label.applies_to, { posts: true, feature_requests: false, roadmap: false, articles: true });
  }
});

test("save_label with one flag changes only that option", async () => {
  const { client, writes } = labelClient(postsOnly);
  await saveLabel.handler({ project_id: "1", label_id: "7", name: "L", color: "000000", applies_to_roadmap: true }, { client });
  assert.deepEqual(JSON.parse(String(writes[0].vars.options)), { ...postsOnly, roadmap: true });
});

test("save_label with an unknown label id is refused before any write", async () => {
  const { client, writes } = labelClient(postsOnly);
  await assert.rejects(
    saveLabel.handler({ project_id: "1", label_id: "99", name: "L", color: "000000" }, { client }),
    /not a label of this workspace/,
  );
  assert.equal(writes.length, 0);
});

test("save_label create uses the dashboard defaults; a modular workspace keeps surfaces without their product off", async () => {
  let { client, writes } = labelClient(null);
  await saveLabel.handler({ project_id: "1", name: "New", color: "000000", applies_to_articles: false }, { client });
  assert.deepEqual(JSON.parse(String(writes[0].vars.options)), {
    post: true,
    feature_request: true,
    roadmap: true,
    knowledge_base: false,
  });

  ({ client, writes } = labelClient(null, { modular: true, plan: { hasFeatureRequest: false, hasKnowledgeBase: false } }));
  await saveLabel.handler({ project_id: "1", name: "New", color: "000000", applies_to_roadmap: true }, { client });
  assert.deepEqual(JSON.parse(String(writes[0].vars.options)), {
    post: true,
    feature_request: false,
    roadmap: false,
    knowledge_base: false,
  });
});

test("list_labels returns applies_to for each label; a missing key is off", async () => {
  const { client } = fakeClient([
    [
      /ListLabels/,
      () => ({
        labels: [
          { id: "1", name: "A", color: "000000", options: JSON.stringify(postsOnly) },
          { id: "2", name: "B", color: "FFFFFF", options: { roadmap: true } },
        ],
      }),
    ],
  ]);
  const res = (await listLabels.handler({ project_id: "1" }, { client })) as any;
  assert.deepEqual(res.labels[0].applies_to, { posts: true, feature_requests: false, roadmap: false, articles: true });
  assert.deepEqual(res.labels[1].applies_to, { posts: false, feature_requests: false, roadmap: true, articles: false });
});

// ---------- feature requests ----------

const storedRequest = {
  id: "5",
  title: "T",
  summary: null,
  is_approved: false,
  is_archived: false,
  is_internal: false,
  issue_id: null,
  labels: [],
  contents: [{ locale_id: "en", title: "T", summary: null }],
};

function frClient() {
  return fakeClient([
    [/ProjectLocales/, () => ({ project: { locale: "en", locales: [{ locale_id: "en" }] } })],
    [/StoredFeatureRequest/, () => ({ featureRequest: structuredClone(storedRequest) })],
    [/CreateFR/, (_q, v) => ({ saveFeatureRequest: { id: "6", title: v.title } })],
    [/UpdateFeatureRequest/, (_q, v) => ({ saveFeatureRequest: { ...storedRequest, is_approved: v.is_approved, is_archived: v.is_archived } })],
  ]);
}

test("create_feature_request is approved by default and pending only when asked", async () => {
  let { client, writes } = frClient();
  await createFeatureRequest.handler({ project_id: "1", title: "Idea" }, { client });
  assert.equal(writes[0].vars.is_approved, true);

  ({ client, writes } = frClient());
  await createFeatureRequest.handler({ project_id: "1", title: "Idea", is_approved: false }, { client });
  assert.equal(writes[0].vars.is_approved, false);
});

test("approved: false on an existing request is refused and nothing is written", async () => {
  let { client, writes } = frClient();
  await assert.rejects(
    updateFeatureRequest.handler({ project_id: "1", feature_request_id: "5", approved: false }, { client }),
    /A request cannot be set back to pending\. Archive it instead\./,
  );
  assert.equal(writes.length, 0);

  ({ client, writes } = frClient());
  await assert.rejects(
    createFeatureRequest.handler({ project_id: "1", title: "T", feature_request_id: "5", is_approved: false }, { client }),
    /cannot be set back to pending/,
  );
  assert.equal(writes.length, 0);
});

test("archived: true also approves, as the dashboard's reject and archive do", async () => {
  const { client, writes } = frClient();
  const res = (await updateFeatureRequest.handler({ project_id: "1", feature_request_id: "5", archived: true }, { client })) as any;
  assert.equal(writes[0].vars.is_archived, true);
  assert.equal(writes[0].vars.is_approved, true);
  assert.equal(res.feature_request.approved, true);
  assert.equal(res.feature_request.archived, true);
});

// ---------- update_widget ----------

function widgetClient(hasThemes: boolean) {
  return fakeClient([
    [/hasThemes/, () => ({ project: { plan: { hasThemes } } })],
    [/saveWidget/, (_q, v) => ({ saveWidget: { id: "1", name: v.name, layout: "modern", options: JSON.parse(String(v.options)) } })],
    [
      /widget\(/,
      () => ({
        widget: { id: "1", name: "Main", mode: "float", action: "sidebar", type: null, layout: "modern", content_to_show: "post", ga_cookie_status: "active", options: {} },
      }),
    ],
  ]);
}

test("update_widget colours are refused without Themes; a name change still works", async () => {
  let { client, writes } = widgetClient(false);
  await assert.rejects(
    updateWidget.handler({ project_id: "1", widget_id: "1", colors: { primary: "#000000" } }, { client }),
    /Widget colours need Themes, which this workspace's plan does not include\./,
  );
  assert.equal(writes.length, 0);

  ({ client, writes } = widgetClient(false));
  await updateWidget.handler({ project_id: "1", widget_id: "1", name: "Renamed" }, { client });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].vars.name, "Renamed");
});

// ---------- limits ----------

test("a roadmap summary over 4,000 characters is refused, naming the limit", () => {
  for (const tool of [createRoadmapItem, updateRoadmapItem]) {
    const base = { project_id: "1", status_id: "2", roadmap_item_id: "3", title: "T" };
    assert.ok(parse(tool, { ...base, summary: "x".repeat(4000) }).success);
    const r = parse(tool, { ...base, summary: "x".repeat(4001) });
    assert.equal(r.success, false);
    assert.match(issueMessage(r), /at most 4,000 characters/);
  }
});

test("a segment title is trimmed and 1 to 64 characters", () => {
  const rules = { all: [{ field: "plan", operator: "equal", value: "pro" }] };
  const ok = parse(saveSegment, { project_id: "1", title: `  ${"a".repeat(64)}  `, rules });
  assert.ok(ok.success && ok.data.title === "a".repeat(64));
  const long = parse(saveSegment, { project_id: "1", title: "a".repeat(65), rules });
  assert.match(issueMessage(long), /at most 64 characters/);
  assert.equal(parse(saveSegment, { project_id: "1", title: "   ", rules }).success, false);
});

test("save_segment takes whole days only; list_external_users keeps fractional days", async () => {
  const { client, writes } = fakeClient([[/segmentProfiles|SegmentProfiles/, () => ({ segmentProfiles: [] })]]);
  await assert.rejects(
    saveSegment.handler(
      { project_id: "1", title: "Recent", rules: { all: [{ field: "seen_at", operator: "lesser", value: "0.5" }] } },
      { client },
    ),
    /whole days for seen_at/,
  );
  assert.equal(writes.length, 0);
  assert.deepEqual(conditionNode({ field: "seen_at", operator: "lesser", value: "0.5" }, "where[0]"), ["lesser", "seen_at", "0.5"]);
});

// ---------- update_post ----------

test("update_post with a language the workspace has not enabled is refused before any write", async () => {
  const { client, writes } = fakeClient([
    [/GetPostKind/, () => ({ post: { type: null, flags: [] } })],
    [/ProjectLocales/, () => ({ project: { locale: "en", locales: [{ locale_id: "en" }, { locale_id: "de" }] } })],
  ]);
  await assert.rejects(
    updatePost.handler({ project_id: "1", post_id: "2", locale: "fr", title: "T", body: "B" }, { client }),
    /Locale 'fr' is not enabled on this project/,
  );
  assert.equal(writes.length, 0);
});

test("update_post uses the workspace's own id for an enabled language", async () => {
  const { client, writes } = fakeClient([
    [/GetPostKind/, () => ({ post: { type: null, flags: [] } })],
    [/ProjectLocales/, () => ({ project: { locale: "en", locales: [{ locale_id: "en" }, { locale_id: "pt-BR" }] } })],
    [/savePost/, () => ({ savePost: { id: "2", title: "T" } })],
  ]);
  await updatePost.handler({ project_id: "1", post_id: "2", locale: "pt-br", title: "T", body: "B" }, { client }).catch(() => {});
  assert.equal((writes[0].vars.contents as Array<{ locale_id: string }>)[0].locale_id, "pt-BR");
});

// ---------- get_workspace ----------

test("get_workspace shows post_customization and widget_themes", async () => {
  const { client } = fakeClient([
    [
      /query GetWorkspace\(/,
      (q) => {
        assert.match(q, /hasPostCustomization/);
        assert.match(q, /hasThemes/);
        return {
          project: {
            id: "1", name: "W", slug: "w", website: null, is_readonly: false, is_demo: false, trial_until: null,
            locale: "en", locales: [{ locale_id: "en", locale: { name: "English" } }],
            plan: { name: "P", hasPostCustomization: true, hasThemes: false },
            email_quota: null,
          },
          apiAccess: { credential: "token", scope: null, has_permissions: true, areas: [] },
        };
      },
    ],
  ]);
  const res = (await getWorkspace.handler({ project_id: "1" }, { client })) as any;
  assert.equal(res.plan.capabilities.post_customization, true);
  assert.equal(res.plan.capabilities.widget_themes, false);
});
