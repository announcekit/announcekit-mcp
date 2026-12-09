/**
 * Shared read-change-save for tools that change an existing feature request.
 *
 * saveFeatureRequest is not partial: labels left out are removed, languages
 * missing from `contents` are deleted, and a wrong `issue_id` is ignored
 * without an error. So the tools read the stored request, change only what the
 * call asked for, and send everything back.
 */

import type { AnnouncekitClient } from "../client/announcekitClient.js";
import { ApiError, ValidationError } from "../core/errors.js";
import { fetchProjectLocales, matchEnabledLocale } from "./projectLocales.js";

export interface StoredFeatureRequest {
  id: string;
  title: string;
  summary: string | null;
  is_approved: boolean;
  is_archived: boolean;
  is_internal: boolean;
  issue_id: string | null;
  labels: Array<{ label_id: string }>;
  contents: Array<{ locale_id: string | null; title: string | null; summary: string | null }>;
}

const FIELDS = "id title summary is_approved is_archived is_internal issue_id labels { label_id } contents { locale_id title summary }";

export async function fetchFeatureRequest(
  client: AnnouncekitClient,
  project_id: string,
  feature_request_id: string,
): Promise<StoredFeatureRequest> {
  const data = await client.graphql<{ featureRequest: StoredFeatureRequest }>(
    `query StoredFeatureRequest($project_id: ID!, $feature_request_id: ID!) {
       featureRequest(project_id: $project_id, feature_request_id: $feature_request_id) { ${FIELDS} }
     }`,
    { project_id, feature_request_id },
  );
  return data.featureRequest;
}

/** Only the fields that are set change; everything else is sent back as stored. */
export interface FeatureRequestChanges {
  title?: string;
  summary?: string;
  /** Language of title/summary; default the workspace's default language. */
  locale?: string;
  label_ids?: string[];
  approved?: boolean;
  archived?: boolean;
  internal?: boolean;
  roadmap_item_id?: string;
}

export const PENDING_REFUSAL = "A request cannot be set back to pending. Archive it instead.";

/** The dashboard never sets a request back to pending; call before any read or write. */
export function assertNotPending(changes: Pick<FeatureRequestChanges, "approved">): void {
  if (changes.approved === false) throw new ValidationError(PENDING_REFUSAL);
}

/** Throws a clear sentence unless the roadmap item is on this workspace's roadmap (not archived or deleted). */
export async function assertRoadmapItem(client: AnnouncekitClient, project_id: string, issue_id: string): Promise<void> {
  try {
    await client.graphql(
      `query RoadmapItemExists($project_id: ID!, $issue_id: ID!) { issue(project_id: $project_id, issue_id: $issue_id) { id } }`,
      { project_id, issue_id },
    );
  } catch (err) {
    if (err instanceof ApiError && /not found/i.test(err.message)) {
      throw new ValidationError(
        `Roadmap item ${issue_id} is not on this workspace's roadmap (it may be archived or deleted). Use list_roadmap for valid ids.`,
      );
    }
    throw err;
  }
}

/** Saves `current` with `changes` applied. Always sends feature_request_id, so it never creates a request. */
export async function saveFeatureRequestChanges(
  client: AnnouncekitClient,
  project_id: string,
  current: StoredFeatureRequest,
  changes: FeatureRequestChanges,
) {
  assertNotPending(changes);
  const pl = await fetchProjectLocales(client, project_id);
  const same = (a: string | null, b: string) => (a ?? "").toLowerCase() === b.toLowerCase();
  // The API refuses a null summary in contents; left out, a language without a description stays without one.
  const withSummary = (summary: string | null) => (summary != null ? { summary } : {});

  const contents: Array<{ locale_id: string; title: string; summary?: string }> = current.contents
    .filter((c) => c.locale_id)
    .map((c) => ({ locale_id: c.locale_id as string, title: c.title ?? "", ...withSummary(c.summary) }));
  // The API needs a default-language entry; an older request may only have the base title.
  if (!contents.some((c) => c.locale_id === pl.defaultLocale)) {
    contents.unshift({ locale_id: pl.defaultLocale, title: current.title, ...withSummary(current.summary) });
  }

  if (changes.title !== undefined || changes.summary !== undefined) {
    const wanted = changes.locale ?? pl.defaultLocale;
    let entry = contents.find((c) => same(c.locale_id, wanted));
    if (!entry) {
      const locale_id = matchEnabledLocale(pl, wanted);
      if (changes.title === undefined) {
        throw new ValidationError(`This request has no '${locale_id}' version yet. Send a title to add it.`);
      }
      entry = { locale_id, title: changes.title };
      contents.push(entry);
    }
    if (changes.title !== undefined) entry.title = changes.title;
    if (changes.summary !== undefined) entry.summary = changes.summary;
  }

  if (changes.roadmap_item_id !== undefined) await assertRoadmapItem(client, project_id, changes.roadmap_item_id);

  const base = contents.find((c) => c.locale_id === pl.defaultLocale)!;
  // Flags left out (undefined) are kept by the API. Archiving also approves, as the dashboard's reject and archive do.
  const { archived, internal } = changes;
  const approved = archived === true ? true : changes.approved;
  const data = await client.graphql<{ saveFeatureRequest: StoredFeatureRequest }>(
    `mutation UpdateFeatureRequest($project_id: ID!, $feature_request_id: ID!, $issue_id: ID, $title: String!, $summary: String,
       $labels: [ID!], $is_archived: Boolean, $is_internal: Boolean, $is_approved: Boolean, $contents: [FeatureRequestContentInput!]!) {
       saveFeatureRequest(project_id: $project_id, feature_request_id: $feature_request_id, issue_id: $issue_id, title: $title,
         summary: $summary, labels: $labels, is_archived: $is_archived, is_internal: $is_internal, is_approved: $is_approved,
         contents: $contents) { ${FIELDS} }
     }`,
    {
      project_id,
      feature_request_id: current.id,
      issue_id: changes.roadmap_item_id,
      title: base.title,
      summary: base.summary ?? null,
      labels: changes.label_ids ?? current.labels.map((l) => l.label_id),
      is_archived: archived,
      is_internal: internal,
      is_approved: approved,
      contents,
    },
  );
  const saved = data.saveFeatureRequest;
  if (changes.roadmap_item_id !== undefined && String(saved.issue_id) !== String(changes.roadmap_item_id)) {
    throw new ApiError(
      `The other changes were saved, but the request was not linked to roadmap item ${changes.roadmap_item_id}. ` +
        "Check the id with list_roadmap.",
    );
  }
  return saved;
}

/** The tools' view of a saved request. */
export function featureRequestSummary(fr: StoredFeatureRequest) {
  return {
    id: fr.id,
    title: fr.title,
    approved: fr.is_approved,
    archived: fr.is_archived,
    internal: fr.is_internal,
    roadmap_item_id: fr.issue_id,
    label_ids: fr.labels.map((l) => l.label_id),
    languages: fr.contents.map((c) => ({ locale: c.locale_id, title: c.title, summary: c.summary })),
  };
}
