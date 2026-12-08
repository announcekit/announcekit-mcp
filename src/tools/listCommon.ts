/**
 * listCommon.ts — Shared inputs for the list tools: whole-day UTC dates, a page
 * size, and the paging block every list returns. Also the analytics tools'
 * range (13 months back at most) and their "not available right now" sentence.
 */

import { z } from "zod";
import { ApiError, ValidationError } from "../core/errors.js";

const DAY = 86_400_000;
// Lower bound of a range given only `until`: before any AnnounceKit data.
const EARLIEST_DAY = "2015-01-01";

export const limitInput = z
  .number()
  .int()
  .min(1)
  .max(50)
  .optional()
  .describe("Items per page, 1-50 (default 20)");

export function dayInput(description: string) {
  return z.string().optional().describe(`${description} Format YYYY-MM-DD, a whole day in UTC.`);
}

/** A strict YYYY-MM-DD day, or a ValidationError that shows the format. */
export function parseDay(value: string, name: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  const date = match ? new Date(Date.UTC(+match[1], +match[2] - 1, +match[3])) : null;
  if (!match || !date || date.toISOString().slice(0, 10) !== match[0]) {
    throw new ValidationError(`${name} must be a date in the format YYYY-MM-DD (for example 2026-01-31), got "${value}".`);
  }
  return match[0];
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * since/until as the app's DateRange (end_date inclusive), or undefined when
 * neither is given. A missing `until` is today, a missing `since` the start of
 * all data.
 */
export function dateRange(since?: string, until?: string): { start_date: string; end_date: string } | undefined {
  if (since === undefined && until === undefined) return undefined;
  const start = since !== undefined ? parseDay(since, "since") : EARLIEST_DAY;
  const end = until !== undefined ? parseDay(until, "until") : todayUtc();
  if (start > end) {
    throw new ValidationError(`since (${start}) is after until (${end}); give dates as YYYY-MM-DD with since on or before until.`);
  }
  return { start_date: start, end_date: end };
}

/** Days from now back to UTC midnight of `day`, as the audience filter's "N days ago" value. */
export function daysAgo(day: string): string {
  return ((Date.now() - Date.parse(`${day}T00:00:00Z`)) / DAY).toFixed(6);
}

export function hasMore(page: number, pages: number): boolean {
  return page + 1 < pages;
}

/** Days back the analytics service keeps (13 months), as the dashboard counts them. */
export const ANALYTICS_KEPT_DAYS = 395;
export const ANALYTICS_UNAVAILABLE = "These numbers are not available right now; try again in a few minutes.";

function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/**
 * since/until for an analytics read (end_date inclusive). A missing `until` is
 * today, a missing `since` covers `defaultDays` days up to `until`; a range
 * reaching before what the analytics service keeps is refused.
 */
export function analyticsRange(since: string | undefined, until: string | undefined, defaultDays: number) {
  const earliest = shiftDay(todayUtc(), -ANALYTICS_KEPT_DAYS);
  const end = until !== undefined ? parseDay(until, "until") : todayUtc();
  const fallback = shiftDay(end, 1 - defaultDays);
  const start = since !== undefined ? parseDay(since, "since") : fallback < earliest ? earliest : fallback;
  if (start < earliest || end < earliest) {
    throw new ValidationError(`Analytics keeps 13 months: give dates on or after ${earliest} (YYYY-MM-DD).`);
  }
  if (start > end) {
    throw new ValidationError(`since (${start}) is after until (${end}); give dates as YYYY-MM-DD with since on or before until.`);
  }
  return { start_date: start, end_date: end };
}

/** The app's answer when the analytics service failed: "Unable to generate report…". */
export function isAnalyticsFailure(err: unknown): boolean {
  return err instanceof ApiError && err.message.includes("Unable to generate report");
}

/** That failure as one plain sentence; any other error as it is. */
export function analyticsError(err: unknown): unknown {
  return isAnalyticsFailure(err) ? new ApiError(ANALYTICS_UNAVAILABLE) : err;
}
