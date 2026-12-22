// In-app messages are made as a banner, a pop-up or a modal, and each goes live the same way. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import createInAppMessage from "../src/tools/createInAppMessage.js";
import updateInAppMessage from "../src/tools/updateInAppMessage.js";
import publishPost from "../src/tools/publishPost.js";
import schedulePost from "../src/tools/schedulePost.js";
import listPosts from "../src/tools/listPosts.js";
import getPost from "../src/tools/getPost.js";

/** Answers each call by its operation name and records every mutation. An unexpected call fails the test. */
function fakeClient(answers: Record<string, unknown>) {
  const mutations: Array<{ name: string; vars: Record<string, unknown> }> = [];
  const client = {
    async graphql(query: string, vars: Record<string, unknown>) {
      const [, op, name] = /(query|mutation)\s+(\w+)/.exec(query) ?? [];
      if (op === "mutation") mutations.push({ name, vars });
      if (!(name in answers)) throw new Error(`unexpected ${op} ${name}`);
      return structuredClone(answers[name]);
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { client: client as any, mutations };
}

const editUrl = (id: string) => `https://example.test/dashboard/post/${id}/edit`;

const modal = {
  id: "7",
  type: "notification",
  status: "Paused",
  is_draft: true,
  is_paused: true,
  is_pushed: false,
  is_pinned: false,
  is_archived: false,
  visible_at: "2026-01-01T00:00:00.000Z",
  expire_at: null,
  flags: ["$non-visible", "boost-overlay"],
  segment_filters: null,
  edit_url: editUrl("7"),
};

test("create_in_app_message makes a banner, a pop-up or a modal", async () => {
  const input = z.object(createInAppMessage.inputSchema);
  assert.equal(input.safeParse({ project_id: "1", kind: "snippet", title: "Hi" }).success, false);

  const kinds = [
    ["banner", "boost-bar", "bar"],
    ["popup", "boost-modal", "modal"],
    ["modal", "boost-overlay", "overlay"],
  ] as const;
  for (const [kind, flag, type] of kinds) {
    assert.equal(input.safeParse({ project_id: "1", kind, title: "Hi" }).success, true);
    const { client, mutations } = fakeClient({
      ProjectLocales: { project: { locale: "en", locales: [{ locale_id: "en" }] } },
      SavePost: { savePost: { ...modal, id: "5", status: "Draft", is_paused: false, flags: [flag], edit_url: editUrl("5") } },
      SaveInAppSettings: { saveNotification: { id: "1" } },
      LiveOfKind: { posts: { list: [] } },
    });
    const created = (await createInAppMessage.handler({ project_id: "1", kind, title: "Hi" }, { client })) as {
      message: { kind: string };
    };
    assert.equal(created.message.kind, kind);
    assert.deepEqual(
      mutations.map((m) => m.name),
      ["SavePost", "SaveInAppSettings"],
    );
    assert.deepEqual(mutations[0].vars.flags, [flag]);
    assert.equal(mutations[1].vars.type, type);
    const options = JSON.parse(String(mutations[1].vars.options));
    assert.equal(options["booster-overlay-size"], kind === "modal" ? "default" : undefined);
    assert.equal(options.showdelay, 0);
  }
});

test("a modal follows the dashboard's limits: title 120, text 400, no link", async () => {
  const { client, mutations } = fakeClient({});
  const call = (args: Record<string, unknown>) =>
    createInAppMessage.handler({ project_id: "1", kind: "modal", title: "Hi", ...args } as never, { client });
  await assert.rejects(call({ title: "x".repeat(121) }), /Modal title can have up to 120/);
  await assert.rejects(call({ body: `<p>${"x".repeat(401)}</p>` }), /Modal's text can have up to 400/);
  await assert.rejects(call({ link_url: "https://example.test" }), /A Modal has no link/);
  assert.deepEqual(mutations, []);
});

test("publish_post, schedule_post and update_in_app_message paused: false take a Modal live", async () => {
  const answers = {
    PublishContext: {
      post: { ...modal, contents: [{ locale_id: "en" }] },
      project: {
        is_subscribable: true,
        locales: [{ locale_id: "en" }],
        plan: { hasSubscriptions: true, hasBoosters: true },
        email_quota: null,
        feeds: [],
      },
      apiAccess: { has_permissions: false, areas: [] },
    },
    PublishWidgets: { widgets: [] },
    LiveOfKind: { posts: { list: [] } },
    SavePost: { savePost: { ...modal, status: "Live", is_draft: false, is_paused: false } },
    InAppPost: { post: { ...modal, contents: [{ locale_id: "en", title: "Old", body: "", name: "Old" }] }, project: { locale: "en" } },
    InAppSettings: { getNotification: { type: "overlay", interaction: "seen_once", url: "", options: "{}" } },
  };
  const later = new Date(Date.now() + 86_400_000).toISOString();

  const newest = /newest in the widget/;
  let run = fakeClient(answers);
  const dry = (await publishPost.handler({ project_id: "1", post_id: "7", dry_run: true }, { client: run.client })) as {
    summary: { warnings: string[] };
  };
  assert.equal(run.mutations.length, 0);
  // The newest-post rule is for a changelog post's Modal booster; the widget keeps a Modal message regardless.
  assert.ok(!dry.summary.warnings.some((w) => newest.test(w)));

  run = fakeClient(answers);
  const published = (await publishPost.handler({ project_id: "1", post_id: "7" }, { client: run.client })) as {
    published: boolean;
    in_app: { kind: string };
    summary: { warnings: string[] };
  };
  assert.equal(published.published, true);
  assert.equal(published.in_app.kind, "modal");
  assert.ok(!published.summary.warnings.some((w) => newest.test(w)));
  assert.deepEqual(run.mutations.map((m) => [m.name, m.vars.is_draft, m.vars.is_paused]), [["SavePost", false, false]]);

  run = fakeClient(answers);
  await schedulePost.handler({ project_id: "1", post_id: "7", visible_at: later }, { client: run.client });
  assert.deepEqual(run.mutations.map((m) => [m.name, m.vars.visible_at]), [["SavePost", later]]);

  run = fakeClient(answers);
  await updateInAppMessage.handler({ project_id: "1", post_id: "7", paused: false }, { client: run.client });
  assert.deepEqual(run.mutations.map((m) => [m.name, m.vars.is_paused, m.vars.flags]), [
    ["SavePost", false, ["$non-visible", "boost-overlay"]],
  ]);
});

test("list_posts and get_post show a Modal, with kind modal and a publish summary", async () => {
  const { client } = fakeClient({
    ListPosts: {
      posts: {
        count: 1,
        page: 0,
        pages: 1,
        list: [{ ...modal, defaultContent: { title: "Old" } }],
      },
    },
    GetPost: {
      post: {
        ...modal,
        created_at: modal.visible_at,
        external_url: null,
        image: null,
        labels: [],
        kb_articles: [],
        contents: [{ locale_id: "en", title: "Old", body: "", summary: null, url: "" }],
      },
    },
    InAppSettings: { getNotification: { type: "overlay", interaction: "seen_once", url: "", options: "{}" } },
    LiveOfKind: { posts: { list: [] } },
    PublishContext: {
      post: { ...modal, contents: [{ locale_id: "en" }] },
      project: {
        is_subscribable: true,
        locales: [{ locale_id: "en" }],
        plan: { hasSubscriptions: true, hasBoosters: true },
        email_quota: null,
        feeds: [],
      },
      apiAccess: { has_permissions: false, areas: [] },
    },
    PublishWidgets: { widgets: [] },
  });

  const listed = (await listPosts.handler({ project_id: "1", type: "in_app" }, { client })) as {
    list: Array<{ id: string; type: string; kind: unknown }>;
  };
  assert.deepEqual(
    listed.list.map(({ id, type, kind }) => ({ id, type, kind })),
    [{ id: "7", type: "notification", kind: "modal" }],
  );

  const post = (await getPost.handler({ project_id: "1", post_id: "7" }, { client })) as {
    type: string;
    settings: { kind: unknown };
    in_app: { audience: string };
    publish_summary: unknown;
  };
  assert.equal(post.type, "notification");
  assert.equal(post.settings.kind, "modal");
  assert.ok(post.in_app.audience);
  assert.ok(post.publish_summary);
  assert.ok(!JSON.stringify(post.publish_summary).includes("newest in the widget"));
});

test("a changelog post with the Modal booster still gets the newest-post warning", async () => {
  const post = { ...modal, type: "post", status: "Draft", is_paused: false };
  const { client, mutations } = fakeClient({
    PublishContext: {
      post: { ...post, contents: [{ locale_id: "en" }] },
      project: {
        is_subscribable: true,
        locales: [{ locale_id: "en" }],
        plan: { hasSubscriptions: true, hasBoosters: true },
        email_quota: null,
        feeds: [],
      },
      apiAccess: { has_permissions: false, areas: [] },
    },
    PublishWidgets: { widgets: [] },
  });
  const dry = (await publishPost.handler({ project_id: "1", post_id: "7", dry_run: true }, { client })) as {
    summary: { warnings: string[] };
  };
  assert.equal(mutations.length, 0);
  assert.ok(dry.summary.warnings.some((w) => /newest in the widget/.test(w)));
});

test("no text says the widget does not show a Modal", () => {
  const files = ["README.md", ...readdirSync(new URL("../src/tools/", import.meta.url)).map((f) => `src/tools/${f}`)];
  for (const f of files) {
    assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"), /does not show (a )?Modal|Modal in-app message is refused/i, f);
  }
});
