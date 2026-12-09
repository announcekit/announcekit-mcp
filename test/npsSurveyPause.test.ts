// A survey goes live only while the workspace has NPS, and update_nps_survey's paused: false never takes it live. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import updateNpsSurvey from "../src/tools/updateNpsSurvey.js";
import publishPost from "../src/tools/publishPost.js";
import schedulePost from "../src/tools/schedulePost.js";
import { NO_NPS_REFUSAL } from "../src/tools/boosterPost.js";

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

/** A survey the app paused when the workspace lost NPS: paused, but not a draft. */
const survey = {
  id: "9",
  type: "nps",
  status: "Paused",
  is_draft: false,
  is_paused: true,
  is_pushed: false,
  is_pinned: false,
  is_archived: false,
  visible_at: "2026-01-01T00:00:00.000Z",
  expire_at: null,
  flags: ["$visible", "boost-nps"],
  segment_filters: null,
  edit_url: "https://example.test/dashboard/post/9/edit",
};
const contents = [{ locale_id: "en", title: "How likely?", body: "", name: "Survey" }];
const settings = { interaction: "submit_response", follow_up_question: "Why?", skip_reason: false, options: "{}" };

test("publish_post, schedule_post and update_nps_survey paused: false refuse a survey without NPS and save nothing", async () => {
  const { client, mutations } = fakeClient({
    PublishContext: {
      post: { ...survey, contents: [{ locale_id: "en" }] },
      project: {
        is_subscribable: true,
        locales: [{ locale_id: "en" }],
        plan: { hasSubscriptions: true, hasBoosters: true },
        email_quota: null,
        feeds: [],
      },
      apiAccess: { has_permissions: false, areas: [], products: ["in_app"] },
    },
    PublishWidgets: { widgets: [] },
    SurveyPost: { post: { ...survey, contents }, project: { locale: "en" }, apiAccess: { products: ["in_app"] } },
  });
  const refused = { message: NO_NPS_REFUSAL };
  const later = new Date(Date.now() + 86_400_000).toISOString();

  await assert.rejects(publishPost.handler({ project_id: "1", post_id: "9", dry_run: true }, { client }), refused);
  await assert.rejects(publishPost.handler({ project_id: "1", post_id: "9" }, { client }), refused);
  await assert.rejects(schedulePost.handler({ project_id: "1", post_id: "9", visible_at: later }, { client }), refused);
  await assert.rejects(updateNpsSurvey.handler({ project_id: "1", post_id: "9", paused: false }, { client }), refused);
  assert.deepEqual(mutations, []);
});

test("update_nps_survey paused: false leaves a paused survey a draft, and leaves one that is not paused as it is", async () => {
  const answers = (post: typeof survey) => ({
    SurveyPost: { post: { ...post, contents }, project: { locale: "en" }, apiAccess: { products: ["nps"] } },
    SavePost: { savePost: { ...post, status: "Draft", is_draft: true, is_paused: false } },
    SurveySettings: { getNps: settings },
    LiveSurvey: { posts: { list: [] } },
  });

  const paused = fakeClient(answers(survey));
  const result = (await updateNpsSurvey.handler({ project_id: "1", post_id: "9", paused: false }, { client: paused.client })) as {
    survey: { status: string; is_draft: boolean; paused: boolean };
  };
  assert.deepEqual(
    paused.mutations.map((m) => m.name),
    ["SavePost"],
  );
  assert.equal(paused.mutations[0].vars.is_draft, true);
  assert.equal(paused.mutations[0].vars.is_paused, false);
  assert.equal(result.survey.status, "draft");

  const live = fakeClient(answers({ ...survey, status: "Live", is_paused: false }));
  const unchanged = (await updateNpsSurvey.handler({ project_id: "1", post_id: "9", paused: false }, { client: live.client })) as {
    updated: boolean;
  };
  assert.deepEqual(live.mutations, []);
  assert.equal(unchanged.updated, false);
});
