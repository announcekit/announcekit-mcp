// In-app messages are made as a banner or a pop-up; an older Modal is listed but never taken live. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import createInAppMessage from "../src/tools/createInAppMessage.js";
import updateInAppMessage from "../src/tools/updateInAppMessage.js";
import publishPost from "../src/tools/publishPost.js";
import schedulePost from "../src/tools/schedulePost.js";
import listPosts from "../src/tools/listPosts.js";
import getPost from "../src/tools/getPost.js";
import { MODAL_REFUSAL } from "../src/tools/boosterPost.js";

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

test("create_in_app_message accepts only a banner or a pop-up", async () => {
  const input = z.object(createInAppMessage.inputSchema);
  assert.equal(input.safeParse({ project_id: "1", kind: "modal", title: "Hi" }).success, false);

  const kinds = [
    ["banner", "boost-bar", "bar"],
    ["popup", "boost-modal", "modal"],
  ] as const;
  for (const [kind, flag, type] of kinds) {
    assert.equal(input.safeParse({ project_id: "1", kind, title: "Hi" }).success, true);
    const { client, mutations } = fakeClient({
      ProjectLocales: { project: { locale: "en", locales: [{ locale_id: "en" }] } },
      SavePost: { savePost: { ...modal, id: "5", status: "Draft", is_paused: false, flags: [flag], edit_url: editUrl("5") } },
      SaveInAppSettings: { saveNotification: { id: "1" } },
      LiveOfKind: { posts: { list: [] } },
    });
    await createInAppMessage.handler({ project_id: "1", kind, title: "Hi" }, { client });
    assert.deepEqual(
      mutations.map((m) => m.name),
      ["SavePost", "SaveInAppSettings"],
    );
    assert.deepEqual(mutations[0].vars.flags, [flag]);
    assert.equal(mutations[1].vars.type, type);
  }
});

test("publish_post, schedule_post and update_in_app_message paused: false refuse a Modal and save nothing", async () => {
  const { client, mutations } = fakeClient({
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
    InAppPost: { post: { ...modal, contents: [{ locale_id: "en", title: "Old", body: "", name: "Old" }] }, project: { locale: "en" } },
  });
  const refused = { message: MODAL_REFUSAL };
  const later = new Date(Date.now() + 86_400_000).toISOString();

  await assert.rejects(publishPost.handler({ project_id: "1", post_id: "7" }, { client }), refused);
  await assert.rejects(schedulePost.handler({ project_id: "1", post_id: "7", visible_at: later }, { client }), refused);
  await assert.rejects(updateInAppMessage.handler({ project_id: "1", post_id: "7", paused: false }, { client }), refused);
  assert.deepEqual(mutations, []);
});

test("list_posts and get_post still show a Modal, with kind modal", async () => {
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
  };
  assert.equal(post.type, "notification");
  assert.equal(post.settings.kind, "modal");
});
