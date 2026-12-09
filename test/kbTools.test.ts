// Knowledge Base tools: status, public address, date window, folder filter and the write tools' saves. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import listArticles from "../src/tools/listArticles.js";
import { kbStatus } from "../src/tools/kbCommon.js";
import updateArticle from "../src/tools/updateArticle.js";
import saveKbFolder from "../src/tools/saveKbFolder.js";
import publishArticle from "../src/tools/publishArticle.js";
import importArticles from "../src/tools/importArticles.js";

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

// Write tools: a fake client that answers the reads and records the save.
function writeClient(read: Record<string, unknown>) {
  const saves: Array<Record<string, unknown>> = [];
  const saved = {
    id: "7", folder_id: "5", is_draft: true, is_archived: false, publish_at: null, published_at: null,
    slug: "a-7", custom_slug: null, labels: [], contents: [{ locale_id: "en", title: "T" }],
  };
  const client = {
    async graphql(query: string, vars: Record<string, unknown>) {
      if (query.includes("SaveKbArticle")) {
        saves.push(vars);
        return { saveKnowledgeBaseArticle: saved };
      }
      if (query.includes("SaveKbFolder")) {
        saves.push(vars);
        return { saveKnowledgeBaseFolder: { id: "5", parent_folder_id: null, sort_index: 0, articles_count: 0, contents: vars.contents } };
      }
      return read;
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { client: client as any, saves };
}

test("update_article with only a title sends a partial save of that title", async () => {
  const { client, saves } = writeClient({
    project: { locale: "en", locales: [{ locale_id: "en" }, { locale_id: "tr" }] },
    knowledgeBaseArticle: { contents: [{ locale_id: "en", title: "Old" }] },
  });
  await updateArticle.handler({ project_id: "1", article_id: "7", title: "New" }, { client });
  assert.deepEqual(saves[0], {
    project_id: "1",
    article_id: "7",
    partial: true,
    contents: [{ locale_id: "en", title: "New" }],
  });
  await assert.rejects(
    updateArticle.handler({ project_id: "1", article_id: "7", locale: "de", title: "X", body: "<p>x</p>" }, { client }),
    /not enabled.*en, tr/,
  );
  await assert.rejects(updateArticle.handler({ project_id: "1", article_id: "7", locale: "tr", title: "X" }, { client }), /both title and body/);
});

test("renaming a folder keeps its other languages", async () => {
  const { client, saves } = writeClient({
    project: { locale: "en" },
    knowledgeBaseFolders: [
      {
        id: "5", parent_folder_id: null, sort_index: 0, articles_count: 0,
        contents: [{ locale_id: "en", name: "Old", description: "d" }, { locale_id: "tr", name: "Eski", description: null }],
      },
    ],
  });
  await saveKbFolder.handler({ project_id: "1", folder_id: "5", name: "New" }, { client });
  assert.equal(saves[0].parent_folder_id, undefined);
  assert.deepEqual(saves[0].contents, [
    { locale_id: "tr", name: "Eski", description: null },
    { locale_id: "en", name: "New", description: "d" },
  ]);
});

test("publish_article refuses a past time and publishes a draft now", async () => {
  const { client, saves } = writeClient({ project: { locale: "en" }, knowledgeBaseArticle: { is_draft: true, is_archived: false } });
  await assert.rejects(publishArticle.handler({ project_id: "1", article_id: "7", publish_at: "2020-01-01" }, { client }), /future/);
  assert.equal(saves.length, 0);
  await publishArticle.handler({ project_id: "1", article_id: "7" }, { client });
  assert.deepEqual(saves[0], { project_id: "1", article_id: "7", partial: true, is_draft: false });
});

// import_articles: a fake client that records the import and answers a given result.
function importClient(articles: unknown[]) {
  const sent: Array<Record<string, unknown>> = [];
  const client = {
    async graphql(_query: string, vars: Record<string, unknown>) {
      sent.push(vars);
      return { importKnowledgeBaseArticles: { articles } };
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { client: client as any, sent };
}

const ok = (id: string) => ({ status: "created", article_id: id, slug: `s-${id}`, error: null, images_copied: 0, images_not_copied: [] });

test("import_articles sends the articles as given, drafts by default", async () => {
  const { client, sent } = importClient([ok("1")]);
  const articles = [{ title: "A", body: "<p>a</p>", slug: "a", folder_path: ["Billing", "Invoices"] }];
  await importArticles.handler({ project_id: "1", articles }, { client });
  assert.deepEqual(sent[0], { project_id: "1", articles, publish: false });
});

test("import_articles refuses 26 articles and an oversized batch without a request", async () => {
  const { client, sent } = importClient([]);
  const many = Array.from({ length: 26 }, (_, i) => ({ title: `T${i}`, body: "<p>x</p>" }));
  await assert.rejects(importArticles.handler({ project_id: "1", articles: many }, { client }), /at most 25/);
  const big = Array.from({ length: 3 }, () => ({ title: "T", body: "x".repeat(400_000) }));
  await assert.rejects(importArticles.handler({ project_id: "1", articles: big }, { client }), /Send fewer articles/);
  await assert.rejects(
    importArticles.handler({ project_id: "1", articles: [{ title: "T", body: "<p>x</p>" }, { title: "Huge", body: "x".repeat(1_100_000) }] }, { client }),
    /Article 2 alone/,
  );
  assert.equal(sent.length, 0);
});

test("import_articles counts the results and notes failures and pictures not copied", async () => {
  const { client } = importClient([
    { ...ok("1"), images_copied: 2, images_not_copied: [{ url: "https://old.example.test/a.png", reason: "Not reachable" }] },
    { status: "exists", article_id: "9", slug: "b", error: null, images_copied: 0, images_not_copied: [] },
    { status: "failed", article_id: null, slug: null, error: "An article needs a title or a body.", images_copied: 0, images_not_copied: [] },
  ]);
  const result = (await importArticles.handler(
    { project_id: "1", articles: [{ title: "A", body: "a" }, { title: "B", body: "b" }, { title: "", body: "" }] },
    { client },
  )) as { created: number; exists: number; failed: number; articles: Array<Record<string, unknown>>; note: string };
  assert.deepEqual([result.created, result.exists, result.failed], [1, 1, 1]);
  assert.equal(result.articles[0].images_copied, 2);
  assert.match(String(result.articles[1].edit_url), /\/dashboard\/knowledge-base\/9\/edit$/);
  assert.deepEqual(result.articles[2], { position: 3, title: "", status: "failed", error: "An article needs a title or a body." });
  assert.match(result.note, /1 article\(s\) failed/);
  assert.match(result.note, /1 picture\(s\) were not copied/);
});
