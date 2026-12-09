// Knowledge Base read tools: status, public address, date window and folder filter. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import listArticles from "../src/tools/listArticles.js";
import { kbStatus } from "../src/tools/kbCommon.js";

const modernFeed = { url: "https://example.test/acme/", is_disabled: false, theme: { layout: { layout_mode: "modern" } } };

function row(id: string, over: Record<string, unknown>) {
  return {
    id,
    folder_id: null,
    is_draft: true,
    is_archived: false,
    publish_at: null,
    updated_at: "2026-01-01T00:00:00.000Z",
    slug: `article-${id}`,
    views_total: 0,
    contents: [{ locale_id: "en", title: `Article ${id}` }],
    ...over,
  };
}

function fakeClient(list: unknown[]) {
  const calls: Array<Record<string, unknown>> = [];
  const client = {
    async graphql(query: string, vars: Record<string, unknown>) {
      calls.push(vars);
      if (query.includes("KbPortals")) return { feeds: [{ ...modernFeed, is_disabled: true }, modernFeed] };
      return {
        project: { locale: "en" },
        knowledgeBaseFolders: [
          { id: "5", parent_folder_id: null, sort_index: 0, articles_count: 1, contents: [{ locale_id: "en", name: "Billing", description: null }] },
        ],
        knowledgeBaseArticles: { list, count: list.length, page: 0, pages: 2 },
      };
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { client: client as any, calls };
}

test("status covers draft, scheduled, published and archived", () => {
  assert.equal(kbStatus({ is_draft: true, is_archived: false, publish_at: null }), "draft");
  assert.equal(kbStatus({ is_draft: true, is_archived: false, publish_at: "2030-01-01T00:00:00Z" }), "scheduled");
  assert.equal(kbStatus({ is_draft: false, is_archived: false }), "published");
  assert.equal(kbStatus({ is_draft: false, is_archived: true }), "archived");
});

test("url only for a published, not archived article; folder by name", async () => {
  const { client } = fakeClient([
    row("1", {}),
    row("2", { is_draft: false, folder_id: "5" }),
    row("3", { is_draft: false, is_archived: true }),
  ]);
  const result = (await listArticles.handler({ project_id: "1" }, { client })) as {
    articles: Array<{ id: string; url: string | null; status: string; folder: unknown }>;
    has_more: boolean;
  };
  assert.deepEqual(
    result.articles.map((a) => [a.id, a.status, a.url]),
    [
      ["1", "draft", null],
      ["2", "published", "https://example.test/acme/knowledge-base/article-2"],
      ["3", "archived", null],
    ],
  );
  assert.deepEqual(result.articles[1].folder, { id: "5", name: "Billing" });
  assert.equal(result.has_more, true);
});

test("updated_since/until become a whole-day window; folder_id none is passed on", async () => {
  const { client, calls } = fakeClient([]);
  await listArticles.handler(
    { project_id: "1", folder_id: "none", updated_since: "2026-01-31", updated_until: "2026-02-28" },
    { client },
  );
  assert.equal(calls[0].folder_id, "none");
  assert.equal(calls[0].updated_from, "2026-01-31T00:00:00.000Z");
  assert.equal(calls[0].updated_to, "2026-03-01T00:00:00.000Z");
});

test("a bad date is refused with the format", async () => {
  const { client } = fakeClient([]);
  await assert.rejects(listArticles.handler({ project_id: "1", updated_since: "31/01/2026" }, { client }), /YYYY-MM-DD/);
  await assert.rejects(
    listArticles.handler({ project_id: "1", updated_since: "2026-02-01", updated_until: "2026-01-01" }, { client }),
    /after updated_until/,
  );
});
