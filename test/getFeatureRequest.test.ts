// get_feature_request lists comments newest first and keeps the newest 50. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import getFeatureRequest from "../src/tools/getFeatureRequest.js";

test("comments come newest first, and the oldest are left out after 50", async () => {
  // The app returns comments oldest first (by id).
  const featureRequestComments = Array.from({ length: 52 }, (_, i) => ({
    id: String(i + 1),
    created_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
    content: `Comment ${i + 1}`,
    status: i % 2 ? "internal" : "public",
    is_admin: false,
    user_info: null,
  }));
  const client = {
    async graphql() {
      return {
        project: { locale: "en" },
        featureRequest: {
          id: "11",
          created_at: "2026-01-01T00:00:00.000Z",
          is_approved: true,
          is_archived: false,
          is_internal: false,
          issue_id: null,
          user_info: null,
          stats: { votes: 0, comments: 52 },
          labels: [],
          contents: [],
        },
        featureRequestComments,
        featureRequestReplies: [],
      };
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await getFeatureRequest.handler({ project_id: "1", feature_request_id: "11" }, { client: client as any });
  const { comment_count, comments } = result as { comment_count: number; comments: Array<{ id: string }> };
  assert.equal(comment_count, 52);
  // Ids compare as numbers: 10 is newer than 9.
  assert.deepEqual(
    comments.map((c) => c.id),
    Array.from({ length: 50 }, (_, i) => String(52 - i)),
  );
});
