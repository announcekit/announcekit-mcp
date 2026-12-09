/**
 * Shared helpers for tools that update an existing post via savePost.
 *
 * Updates use savePost's partial mode: only the variables that are sent change.
 * Languages, a language's summary, boosters, labels, targeting and the cover
 * that are left out are kept as stored, so the tools never read and resend the
 * whole post (which overwrote dashboard edits made in between).
 *
 * `image_id` (the cover): leave the variable out to keep the stored cover; set it
 * only when the cover changes (null removes it).
 */

import type { AnnouncekitClient } from "../client/announcekitClient.js";

/** The stored text of each language, for an edit that changes only the title or only the body. */
export async function fetchPostTexts(
  client: AnnouncekitClient,
  project_id: string,
  post_id: string,
): Promise<Array<{ locale_id: string; title: string; body: string }>> {
  const data = await client.graphql<{ post: { contents: Array<{ locale_id: string; title: string; body: string }> } }>(
    `query GetPostTexts($project_id: ID!, $post_id: ID!) {
       post(project_id: $project_id, post_id: $post_id) {
         contents { locale_id title body }
       }
     }`,
    { project_id, post_id },
  );
  return data.post.contents;
}

/**
 * The dashboard editor that opens this post. The API's edit_url is the changelog editor; an in-app message opens in
 * the In-app Notifications editor and a survey in the NPS editor instead (the classic dashboard opens their lists).
 */
export function editUrlOf(post: { id: string; type?: string | null; edit_url: string }): string {
  const base = post.edit_url.replace(/\/dashboard\/.*$/, "");
  if (post.type === "notification") return `${base}/dashboard/inappnotifications?notification=${post.id}`;
  if (post.type === "nps") return `${base}/dashboard/nps?survey=${post.id}`;
  return post.edit_url;
}

/** What every savePost call reads back (create, update, duplicate, publish). */
export const SAVE_POST_FIELDS = "id type status is_draft is_paused is_pushed is_pinned is_archived visible_at expire_at flags edit_url";

export const SAVE_POST_MUTATION = `
  mutation SavePost(
    $project_id: ID!
    $post_id: ID
    $partial: Boolean
    $contents: [PostContentInput!]
    $is_draft: Boolean
    $is_pushed: Boolean
    $is_pinned: Boolean
    $visible_at: Date
    $expire_at: Date
    $labels: [ID!]
    $flags: [String!]
    $segment_filters: JSONObject
    $image_id: ID
    $type: String
    $is_paused: Boolean
    $kb_article_ids: [ID!]
  ) {
    savePost(
      project_id: $project_id
      post_id: $post_id
      partial: $partial
      contents: $contents
      is_draft: $is_draft
      is_pushed: $is_pushed
      is_pinned: $is_pinned
      visible_at: $visible_at
      expire_at: $expire_at
      labels: $labels
      flags: $flags
      segment_filters: $segment_filters
      image_id: $image_id
      type: $type
      is_paused: $is_paused
      kb_article_ids: $kb_article_ids
    ) {
      ${SAVE_POST_FIELDS}
    }
  }`;

export interface SavePostResult {
  savePost: {
    id: string;
    type: string | null;
    status: string | null;
    is_draft: boolean;
    is_paused: boolean | null;
    is_pushed: boolean;
    is_pinned: boolean;
    is_archived: boolean | null;
    visible_at: string;
    expire_at: string | null;
    flags: string[];
    edit_url: string;
  };
}

type ArchivedPost = { id: string; type: string | null; status: string | null; is_archived: boolean | null; edit_url: string };

/**
 * Archives or unarchives one post with the dashboard's bulk action. Returns true when it changed the post, false
 * when the API skipped it (already in that state, or a kind that cannot be archived).
 */
export async function archiveAction(
  client: AnnouncekitClient,
  project_id: string,
  post_id: string,
  action: "archive" | "unarchive",
): Promise<{ changed: boolean; post: ArchivedPost }> {
  const data = await client.graphql<{ bulkUpdatePosts: { done: number; skipped: number } }>(
    `mutation ArchivePost($project_id: ID!, $post_ids: [ID!]!, $action: String!) {
       bulkUpdatePosts(project_id: $project_id, post_ids: $post_ids, action: $action) { done skipped }
     }`,
    { project_id, post_ids: [post_id], action },
  );
  const read = await client.graphql<{ post: ArchivedPost }>(
    `query ArchivedPost($project_id: ID!, $post_id: ID!) {
       post(project_id: $project_id, post_id: $post_id) { id type status is_archived edit_url }
     }`,
    { project_id, post_id },
  );
  return { changed: data.bulkUpdatePosts.done > 0, post: { ...read.post, edit_url: editUrlOf(read.post) } };
}
