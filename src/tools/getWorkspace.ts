/**
 * get_workspace — What a workspace is and what this connection may do in it,
 * in one call: languages, read-only state, plan capabilities, products, access,
 * limits, product details, labels and template titles.
 *
 * Two API requests. The first reads fields every token may read. The second
 * asks only for the root fields this token may read (decided from apiAccess),
 * because the API refuses the whole document when one field is not allowed.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ApiError } from "../core/errors.js";
import { toProjectLocales, type ProjectLocaleFields } from "./projectLocales.js";

/** Fixed in the app for every plan. */
const API_REQUESTS_PER_MINUTE = 60;

interface Plan {
  name: string;
  hasSegmentation: boolean;
  hasBoosters: boolean;
  hasSubscriptions: boolean;
  hasMultiLanguage: boolean;
  hasCustomLabels: boolean;
  hasUserTracking: boolean;
  hasChangelog: boolean;
  hasKnowledgeBase: boolean;
  hasFeatureRequest: boolean;
  hasRoadmap: boolean;
  hasNps: boolean;
  hasNotify: boolean;
  hasTours: boolean;
  hasPostCustomization: boolean;
  hasThemes: boolean;
}

interface Area {
  key: string;
  name: string;
  level: "none" | "read" | "write";
}

interface FirstResult {
  project: Omit<ProjectLocaleFields, "locales"> & {
    id: string;
    name: string;
    slug: string;
    website: string | null;
    is_readonly: boolean;
    is_demo: boolean;
    trial_until: string | null;
    locales: Array<{ locale_id: string; locale: { name: string } | null }>;
    plan: Plan;
    email_quota: {
      limit: number;
      used: number;
      remaining: number;
      resets_at: string | null;
      subscribers: number;
    } | null;
  };
  apiAccess: {
    credential: string;
    scope: string | null;
    has_permissions: boolean;
    areas: Area[];
  };
}

interface SecondResult {
  labels?: Array<{ id: string; name: string; color: string }>;
  feeds?: Array<{ name: string; url: string; is_private: boolean; is_disabled: boolean }>;
  getProjectDetails?: { url: string; description: string; user_persona: string };
  postTemplates?: Array<{ id: string; title: string }>;
  emailConfig?: {
    is_enabled: boolean | null;
    sending_interval: string | null;
    send_day: number | null;
    include_labels: string[] | null;
    filter_labels: string[] | null;
    include_segmented_posts: boolean | null;
    post_content_type: string | null;
    last_send_date: string | null;
  };
  checkEmailDigest?: { id: string } | null;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const notAvailable = (reason: string) => ({ available: false, reason });

export default defineTool({
  name: "get_workspace",
  title: "Get Workspace",
  description:
    "Returns what a workspace is and what this connection may do in it, in one call: name and " +
    "public changelog URLs, read-only state, default and enabled languages, plan capabilities, " +
    "active products, this token's access, API and email limits, product details, labels, " +
    "post template titles and, with Workspace setup read, the email digest settings (email_digest, read-only). Call it once after choosing the project and before writing or " +
    "publishing, and respect read_only, the enabled languages and the capabilities. A section " +
    "this token may not read comes back as { available: false, reason }. There is no tone " +
    "setting: for tone of voice, read two or three recent published posts with list_posts and " +
    "get_post and match them.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
  },
  handler: async ({ project_id }, { client }) => {
    // Request 1: allowed for every token. Errors (e.g. another workspace) propagate.
    const { project: p, apiAccess: access } = await client.graphql<FirstResult>(
      `query GetWorkspace($project_id: ID!) {
         project(project_id: $project_id) {
           id name slug website is_readonly is_demo trial_until
           locale locales { locale_id locale { name } }
           plan {
             name hasSegmentation hasBoosters hasSubscriptions hasMultiLanguage hasCustomLabels
             hasUserTracking hasChangelog hasKnowledgeBase hasFeatureRequest hasRoadmap hasNps
             hasNotify hasTours hasPostCustomization hasThemes
           }
           email_quota { limit used remaining resets_at subscribers }
         }
         apiAccess(project_id: $project_id) { credential scope has_permissions areas { key name level } }
       }`,
      { project_id },
    );

    // Request 2: only the root fields this token may read. A token without a
    // permission set (legacy scope, OAuth) is not limited by area.
    const area = (key: string, fallbackName: string) => {
      const a = access.areas.find((x) => x.key === key);
      const name = a?.name ?? fallbackName;
      const canRead = !access.has_permissions || a?.level === "read" || a?.level === "write";
      return { canRead, reason: `This token cannot read ${name}. It needs the ${name} permission.` };
    };
    const setup = area("setup", "Workspace setup");
    const posts = area("posts", "Posts & templates");

    const fields: string[] = [];
    if (setup.canRead) {
      fields.push(
        "labels(project_id: $project_id) { id name color }",
        "feeds(project_id: $project_id) { name url is_private is_disabled }",
        "getProjectDetails(project_id: $project_id) { url description user_persona }",
        "emailConfig(project_id: $project_id) { is_enabled sending_interval send_day include_labels filter_labels include_segmented_posts post_content_type last_send_date }",
        "checkEmailDigest(project_id: $project_id) { id }",
      );
    }
    if (posts.canRead) fields.push("postTemplates(project_id: $project_id) { id title }");

    let second: SecondResult = {};
    let secondError: string | undefined;
    if (fields.length) {
      try {
        second = await client.graphql<SecondResult>(
          `query GetWorkspaceSetup($project_id: ID!) { ${fields.join(" ")} }`,
          { project_id },
        );
      } catch (e) {
        // An area rule we did not predict: report the sections, keep the call.
        if (!(e instanceof ApiError)) throw e;
        secondError = e.message;
      }
    }
    const section = <T>(canRead: boolean, reason: string, value: T | undefined, build: (v: T) => unknown) => {
      if (!canRead) return notAvailable(reason);
      if (secondError !== undefined || value === undefined) return notAvailable(secondError ?? "Not returned by the API.");
      return build(value);
    };

    const names = new Map(p.locales.map((l) => [l.locale_id, l.locale?.name ?? l.locale_id]));
    const locales = toProjectLocales(p);
    const lang = (id: string) => ({ id, name: names.get(id) ?? id });
    const defaultFirst = [
      ...locales.enabled.filter((id) => id === locales.defaultLocale),
      ...locales.enabled.filter((id) => id !== locales.defaultLocale),
    ];

    const plan = p.plan;
    const quota = p.email_quota;

    return {
      workspace: {
        id: p.id,
        name: p.name,
        slug: p.slug,
        website: p.website,
        portal_urls: section(setup.canRead, setup.reason, second.feeds, (feeds) =>
          feeds
            .filter((f) => !f.is_disabled)
            .map((f) => ({ name: f.name, url: f.url, ...(f.is_private ? { private: true } : {}) })),
        ),
      },
      state: {
        read_only: p.is_readonly,
        ...(p.is_readonly
          ? { read_only_note: "This workspace is read-only until its plan is upgraded; writes will be refused." }
          : {}),
        trial_until: p.trial_until,
        is_demo: p.is_demo,
      },
      languages: {
        default: lang(locales.defaultLocale),
        enabled: defaultFirst.map(lang),
      },
      plan: {
        name: plan.name,
        capabilities: {
          segmentation: plan.hasSegmentation,
          boosters: plan.hasBoosters,
          email_to_subscribers: plan.hasSubscriptions,
          multi_language: plan.hasMultiLanguage,
          custom_labels: plan.hasCustomLabels,
          user_tracking: plan.hasUserTracking,
          post_customization: plan.hasPostCustomization,
          widget_themes: plan.hasThemes,
        },
      },
      products: {
        changelog: plan.hasChangelog,
        knowledge_base: plan.hasKnowledgeBase,
        feature_requests: plan.hasFeatureRequest,
        roadmap: plan.hasRoadmap,
        nps: plan.hasNps,
        in_app_notifications: plan.hasNotify,
        tours: plan.hasTours,
      },
      access: {
        credential: access.credential,
        scope: access.scope,
        has_permissions: access.has_permissions,
        ...(access.has_permissions
          ? { areas: access.areas.map((a) => ({ key: a.key, name: a.name, level: a.level })) }
          : {}),
      },
      limits: {
        api_requests_per_minute: API_REQUESTS_PER_MINUTE,
        email: quota
          ? {
              limit: quota.limit,
              used: quota.used,
              remaining: quota.remaining,
              resets_at: quota.resets_at,
              subscribers: quota.subscribers,
            }
          : null,
        ...(quota
          ? {}
          : { email_note: "No email quota is tracked for this workspace; plan.capabilities.email_to_subscribers says whether it can email subscribers." }),
      },
      product_details: section(setup.canRead, setup.reason, second.getProjectDetails, (d) => {
        if (!d.description && !d.user_persona) return { note: "No product details are stored for this workspace." };
        return {
          ...(d.description ? { description: d.description } : {}),
          ...(d.user_persona ? { audience: d.user_persona } : {}),
          ...(d.url ? { url: d.url } : {}),
          source: "generated from the website at signup; the customer may not have reviewed it",
        };
      }),
      labels: section(setup.canRead, setup.reason, second.labels, (labels) => labels),
      // Only with Workspace setup read; otherwise no block at all.
      ...(setup.canRead && secondError === undefined && second.emailConfig
        ? { email_digest: emailDigest(second.emailConfig, second.checkEmailDigest ?? null, second.labels ?? []) }
        : {}),
      post_templates: section(posts.canRead, posts.reason, second.postTemplates, (templates) =>
        templates.map((t) => ({ id: t.id, title: t.title })),
      ),
    };
  },
});

/** The email digest as the dashboard's Email settings show it. Label ids become names. */
function emailDigest(
  c: NonNullable<SecondResult["emailConfig"]>,
  pending: { id: string } | null,
  labels: Array<{ id: string; name: string }>,
) {
  const names = new Map(labels.map((l) => [String(l.id), l.name]));
  const labelNames = (ids: string[] | null) => (ids ?? []).map((id) => names.get(String(id)) ?? String(id));
  return {
    enabled: !!c.is_enabled,
    ...(c.is_enabled
      ? {
          interval: c.sending_interval,
          send_day: c.send_day === null ? null : (WEEKDAYS[c.send_day] ?? c.send_day),
          include_labels: labelNames(c.include_labels),
          filter_labels: labelNames(c.filter_labels),
          include_segmented_posts: !!c.include_segmented_posts,
          post_content: c.post_content_type,
          digest_pending: pending !== null,
        }
      : {}),
    last_send_date: c.last_send_date,
    note: "The email digest is changed in the dashboard (Settings, Email); this connection can only read it.",
  };
}
