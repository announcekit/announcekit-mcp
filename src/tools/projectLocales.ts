/**
 * Project language helpers. The API requires every post and feature request to
 * have content in the project's default locale (exact id match), and it accepts
 * content in locales the project has not enabled. These helpers check both
 * before a mutation and return the project's own locale ids.
 */

import type { AnnouncekitClient } from "../client/announcekitClient.js";
import { ValidationError } from "../core/errors.js";

export interface ProjectLocales {
  defaultLocale: string;
  enabled: string[];
}

/** The `locale` and `locales` fields of a Project; `locales` comes default first. */
export interface ProjectLocaleFields {
  locale: string;
  locales: Array<{ locale_id: string }>;
}

export function toProjectLocales(project: ProjectLocaleFields): ProjectLocales {
  return { defaultLocale: project.locale, enabled: project.locales.map((l) => l.locale_id) };
}

export async function fetchProjectLocales(
  client: AnnouncekitClient,
  project_id: string,
): Promise<ProjectLocales> {
  const { project } = await client.graphql<{ project: ProjectLocaleFields }>(
    `query ProjectLocales($project_id: ID!) {
       project(project_id: $project_id) { locale locales { locale_id } }
     }`,
    { project_id },
  );
  return toProjectLocales(project);
}

function enabledList(p: ProjectLocales): string {
  return p.enabled.length ? p.enabled.join(", ") : "(none)";
}

/**
 * Throws unless `locale` (if given) is the project's default; case-insensitive.
 * `kind` names the item ("post"), `howTo` ends the message with what to send.
 */
export function assertDefaultLocale(
  p: ProjectLocales,
  locale: string | undefined,
  kind: string,
  howTo: string,
): void {
  if (locale === undefined || locale.toLowerCase() === p.defaultLocale.toLowerCase()) return;
  const d = p.defaultLocale;
  throw new ValidationError(
    `This workspace's default language is '${d}' (enabled: ${enabledList(p)}). ` +
      `A ${kind} needs its '${d}' version first: send the '${d}' text ${howTo}.`,
  );
}

/** Returns the project's own id for an enabled locale, or throws listing the enabled ones. */
export function matchEnabledLocale(p: ProjectLocales, locale: string): string {
  const matched = p.enabled.find((id) => id.toLowerCase() === locale.toLowerCase());
  if (!matched) {
    throw new ValidationError(
      `Locale '${locale}' is not enabled on this project. ` +
        `Available locales: ${enabledList(p)}. ` +
        `Enable it in the project's locale settings first.`,
    );
  }
  return matched;
}
