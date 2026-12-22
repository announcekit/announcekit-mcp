// identified_only on create_nps_survey and update_nps_survey: sent when given, kept when omitted. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import createNpsSurvey from "../src/tools/createNpsSurvey.js";
import updateNpsSurvey from "../src/tools/updateNpsSurvey.js";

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

const survey = {
  id: "9",
  type: "nps",
  status: "Draft",
  is_draft: true,
  is_paused: false,
  expire_at: null,
  flags: ["boost-nps"],
  segment_filters: null,
  edit_url: "https://example.test/dashboard/post/9/edit",
};
const contents = [{ locale_id: "en", title: "How likely?", body: "", name: "Survey" }];
const answers = (identified_only?: boolean) => ({
  ProjectLocales: { project: { locale: "en", locales: [{ locale_id: "en" }] } },
  SavePost: { savePost: survey },
  SaveSurveySettings: { saveNps: { id: "1" } },
  SurveyPost: { post: { ...survey, contents }, project: { locale: "en" }, apiAccess: { products: ["nps"] } },
  SurveySettings: { getNps: { interaction: "submit_response", follow_up_question: "Why?", skip_reason: false, identified_only, options: "{}" } },
  LiveSurvey: { posts: { list: [] } },
});
const saved = (mutations: Array<{ name: string; vars: Record<string, unknown> }>) =>
  mutations.filter((m) => m.name === "SaveSurveySettings").map((m) => m.vars.identified_only);

test("create_nps_survey sends identified_only, false when omitted", async () => {
  const on = fakeClient(answers());
  const result = (await createNpsSurvey.handler({ project_id: "1", identified_only: true }, { client: on.client })) as {
    settings: { identified_only: boolean };
    audience: string;
  };
  assert.deepEqual(saved(on.mutations), [true]);
  assert.equal(result.settings.identified_only, true);
  assert.match(result.audience, /Only identified users/);

  const off = fakeClient(answers());
  const plain = (await createNpsSurvey.handler({ project_id: "1" }, { client: off.client })) as { audience: string };
  assert.deepEqual(saved(off.mutations), [false]);
  assert.match(plain.audience, /Every visitor/);
});

test("update_nps_survey keeps a stored identified_only, and writes it when it is the only change", async () => {
  const keep = fakeClient(answers(true));
  await updateNpsSurvey.handler({ project_id: "1", post_id: "9", ask_reason: false }, { client: keep.client });
  assert.deepEqual(saved(keep.mutations), [true]);

  const clear = fakeClient(answers(true));
  const result = (await updateNpsSurvey.handler({ project_id: "1", post_id: "9", identified_only: false }, { client: clear.client })) as {
    updated: boolean;
  };
  assert.deepEqual(saved(clear.mutations), [false]);
  assert.equal(result.updated, true);
});
