/**
 * get_portal — One portal's (public changelog page's) setup as the dashboard
 * shows it. The injected script, IP lists, sign-in secrets and every other raw
 * metadata key are never returned: the result is built from a whitelist.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import { loadConfig } from "../config.js";

interface FeedRecord {
  id: string;
  name: string;
  slug: string;
  url: string;
  custom_host: string | null;
  website: string | null;
  color: string;
  is_private: boolean;
  is_disabled: boolean;
  is_unindexed: boolean;
  metadata: Record<string, unknown> | null;
  theme: Record<string, unknown> | null;
}

export default defineTool({
  name: "get_portal",
  title: "Get Portal",
  description:
    "Returns one portal's setup (the public page where the changelog appears) as the dashboard shows it: " +
    "name, public address, custom domain, website, colour, description, theme name and whether it is " +
    "private, disabled, hidden from search engines or requires sign-in, with edit_url. feed_id comes from " +
    "list_feeds and may be left out when the workspace has one portal. Portal settings are changed in the dashboard.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    feed_id: z.string().optional().describe("The portal's id (from list_feeds); optional when there is only one"),
  },
  handler: async ({ project_id, feed_id }, { client }) => {
    let id = feed_id;
    if (!id) {
      const { feeds } = await client.graphql<{ feeds: Array<{ id: string; name: string; url: string }> }>(
        `query PortalIds($project_id: ID!) { feeds(project_id: $project_id) { id name url } }`,
        { project_id },
      );
      if (feeds.length === 0) throw new ValidationError("This workspace has no portal.");
      if (feeds.length > 1) {
        const list = feeds.map((f) => `${f.id} (${f.name}, ${f.url})`).join("; ");
        throw new ValidationError(`This workspace has ${feeds.length} portals. Pass feed_id, one of: ${list}.`);
      }
      id = String(feeds[0].id);
    }

    const { feed: f } = await client.graphql<{ feed: FeedRecord }>(
      `query GetPortal($project_id: ID!, $feed_id: ID!) {
         feed(project_id: $project_id, feed_id: $feed_id) {
           id name slug url custom_host website color is_private is_disabled is_unindexed metadata theme
         }
       }`,
      { project_id, feed_id: id },
    );
    const metadata = (typeof f.metadata === "string" ? JSON.parse(f.metadata) : f.metadata) ?? {};
    const theme = (typeof f.theme === "string" ? JSON.parse(f.theme) : f.theme) ?? {};
    const text = (v: unknown) => (typeof v === "string" && v ? v : null);

    return {
      portal: {
        id: String(f.id),
        name: f.name,
        slug: f.slug,
        url: f.url,
        custom_domain: f.custom_host || null,
        website: f.website || null,
        color: f.color ? `#${f.color.replace(/^#/, "")}` : null,
        description: text(metadata.description),
        theme: text(theme.name) ?? "default",
        private: f.is_private,
        // Sign-in (JWT) is only enforced on a private portal (dashboard Privacy page).
        sign_in_required: f.is_private && metadata.force_jwt === true,
        disabled: f.is_disabled,
        hidden_from_search_engines: f.is_unindexed,
        edit_url: `${loadConfig().apiBaseUrl.replace(/\/+$/, "")}/dashboard/settings/feeds`,
        note: "Portal settings are changed in the dashboard (edit_url opens the portal settings of the workspace selected there).",
      },
    };
  },
});
