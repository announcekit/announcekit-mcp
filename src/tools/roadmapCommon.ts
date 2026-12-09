/**
 * Shared read-change-save for tools that change an existing roadmap item.
 *
 * saveIssue is not partial: labels left out are removed and sort_index left out
 * becomes 0 (the top of the column). So the tools read the stored item and send
 * its status, title, labels and position back. summary and due_at are kept by
 * the API when they are left out, so they are sent only when they change.
 */

import type { AnnouncekitClient } from "../client/announcekitClient.js";
import { ValidationError } from "../core/errors.js";
import { parseDay } from "./listCommon.js";

/** The dashboard's cap on a roadmap item's summary (roadmap item editor). */
export const SUMMARY_MAX = 4000;
export const SUMMARY_REFUSAL = "A roadmap item's summary can be at most 4,000 characters.";

export interface StoredIssue {
  id: string;
  status_id: string;
  title: string;
  summary: string | null;
  due_at: string | null;
  sort_index: number;
  labels: Array<{ label_id: string }>;
}

const FIELDS = "id status_id title summary due_at sort_index labels { label_id }";

export async function fetchIssue(client: AnnouncekitClient, project_id: string, issue_id: string): Promise<StoredIssue> {
  const data = await client.graphql<{ issue: StoredIssue }>(
    `query StoredIssue($project_id: ID!, $issue_id: ID!) { issue(project_id: $project_id, issue_id: $issue_id) { ${FIELDS} } }`,
    { project_id, issue_id },
  );
  return data.issue;
}

/** Only the fields that are set change. due_at: null clears the date. */
export interface IssueChanges {
  title?: string;
  summary?: string;
  due_at?: string | null;
  status_id?: string;
  label_ids?: string[];
}

/** A sort_index after the last item of the column (0 when it is empty); checks the column exists. */
async function endOfColumn(client: AnnouncekitClient, project_id: string, status_id: string, issue_id: string): Promise<number> {
  // issues returns up to 250 items and ignores its page; its statuses filter is not used.
  const data = await client.graphql<{
    statuses: Array<{ id: string }>;
    issues: { list: Array<{ id: string; status_id: string; sort_index: number }> };
  }>(
    `query RoadmapColumns($project_id: ID!) {
       statuses(project_id: $project_id) { id }
       issues(project_id: $project_id) { list { id status_id sort_index } }
     }`,
    { project_id },
  );
  if (!data.statuses.some((s) => String(s.id) === status_id)) {
    throw new ValidationError(`status_id ${status_id} is not a column of this roadmap. Use list_roadmap for valid status ids.`);
  }
  const others = data.issues.list.filter((i) => String(i.status_id) === status_id && String(i.id) !== issue_id);
  return others.length ? Math.max(...others.map((i) => i.sort_index)) + 1 : 0;
}

export async function saveIssueChanges(client: AnnouncekitClient, project_id: string, current: StoredIssue, changes: IssueChanges) {
  const status_id = changes.status_id !== undefined ? String(changes.status_id) : String(current.status_id);
  const moved = status_id !== String(current.status_id);
  const sort_index = moved ? await endOfColumn(client, project_id, status_id, String(current.id)) : current.sort_index;

  const data = await client.graphql<{ saveIssue: StoredIssue & { status: { id: string; name: string } } }>(
    `mutation UpdateIssue($project_id: ID!, $issue_id: ID!, $status_id: ID!, $title: String!, $summary: String, $due_at: Date,
       $labels: [ID!], $sort_index: Int) {
       saveIssue(project_id: $project_id, issue_id: $issue_id, status_id: $status_id, title: $title, summary: $summary,
         due_at: $due_at, labels: $labels, sort_index: $sort_index) { ${FIELDS} status { id name } }
     }`,
    {
      project_id,
      issue_id: current.id,
      status_id,
      title: changes.title ?? current.title,
      // Left out (undefined) keeps the stored value; JSON drops undefined.
      summary: changes.summary,
      due_at: changes.due_at === undefined || changes.due_at === null ? changes.due_at : parseDay(changes.due_at, "due_at"),
      labels: changes.label_ids ?? current.labels.map((l) => l.label_id),
      sort_index,
    },
  );
  return data.saveIssue;
}

/** The tools' view of a saved roadmap item. */
export function roadmapItemSummary(item: StoredIssue & { status: { id: string; name: string } }) {
  return {
    id: item.id,
    title: item.title,
    summary: item.summary,
    due_at: item.due_at,
    status: item.status,
    position: item.sort_index,
    label_ids: item.labels.map((l) => l.label_id),
  };
}
