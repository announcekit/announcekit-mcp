/**
 * list_projects — Lists the projects the user can access.
 * Usually called first, since other tools need a project_id.
 */

import { defineTool } from "../core/tool.js";
import { AuthError } from "../core/errors.js";

interface MeProjects {
  me: {
    memberships: Array<{
      member_role: string;
      project: {
        id: string;
        name: string;
        slug: string;
        website?: string;
        locale: string;
        locales: Array<{ locale_id: string }>;
      };
    }>;
  } | null;
}

export default defineTool({
  name: "list_projects",
  title: "List Projects",
  description:
    "Lists the Announcekit projects the user can access. Use this to get the " +
    "project_id needed to create/list posts or fetch statistics, and each " +
    "project's default_locale and enabled locales.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {},
  handler: async (_args, { client }) => {
    const data = await client.graphql<MeProjects>(
      `query ListProjects {
         me { memberships { member_role project { id name slug website locale locales { locale_id } } } }
       }`
    );
    // `me` is null when the token is invalid or expired.
    if (!data.me) throw new AuthError("Invalid or expired access token.");
    const projects = data.me.memberships.map(({ member_role, project: { locale, locales, ...p } }) => ({
      ...p,
      role: member_role,
      default_locale: locale,
      locales: locales.map((l) => l.locale_id),
    }));
    return { count: projects.length, projects };
  },
});
