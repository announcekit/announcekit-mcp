/**
 * import_articles — Up to 25 Knowledge Base articles in one call, with their
 * folders and images, through the app's importKnowledgeBaseArticles. The app
 * finds or creates the folders, skips articles whose slug already exists,
 * copies outside images itself (its own limits, not the post tools' 10) and
 * answers one result per article. Drafts unless `publish: true`.
 */

import { z } from "zod";
import { defineTool } from "../core/tool.js";
import { ValidationError } from "../core/errors.js";
import { kbEditUrl } from "./kbCommon.js";

const MAX_ARTICLES = 25;
// The API refuses a request body over 1 MiB with a bare HTTP 413; stay under it with room to spare.
const MAX_REQUEST_BYTES = 1_000_000;

const IMPORT_MUTATION = `mutation ImportKbArticles($project_id: ID!, $articles: [KnowledgeBaseArticleImportInput!]!, $publish: Boolean) {
    importKnowledgeBaseArticles(project_id: $project_id, articles: $articles, publish: $publish) {
      articles { status article_id slug error images_copied images_not_copied { url reason } }
    }
  }`;

interface ImportResult {
  status: "created" | "exists" | "failed";
  article_id: string | null;
  slug: string | null;
  error: string | null;
  images_copied: number | null;
  images_not_copied: Array<{ url: string; reason: string }> | null;
}

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value), "utf8");

export default defineTool({
  name: "import_articles",
  title: "Import Knowledge Base Articles",
  description:
    `Imports up to ${MAX_ARTICLES} Knowledge Base articles in one call, in the workspace's default language, with their ` +
    "folders and images. Use it to move a help centre in: " +
    "(1) read the old help centre with your own tools; " +
    `(2) send the articles in batches of up to ${MAX_ARTICLES}, one call at a time, never in parallel (a second import ` +
    "is refused while one runs); " +
    "(3) give every article its old slug: an article whose slug already exists is not written again (status `exists`), " +
    "so a repeated batch writes nothing twice; " +
    "(4) `folder_path` is the old category, then the old section (one or two names; a folder is matched by name, case " +
    "ignored, and created when missing); " +
    "(5) images must be <img> tags with public http(s) addresses; the app copies them into AnnounceKit; " +
    "(6) read every result and tell the user which articles failed (with the reason) and which pictures were not " +
    "copied (they still point at the old site); " +
    "(7) when a call ends without a result, send the same batch again. " +
    "A workspace can import at most 500 articles and copy 1,500 images an hour; a request is at most about 1 MB, so " +
    "send fewer articles per call when bodies are long. " +
    "Articles are DRAFTS unless publish: true. Before publish: true, tell the user how many articles will go live and " +
    "wait for a yes; it needs the Publish & send permission, and without it the call is refused before anything is written.",
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  inputSchema: {
    project_id: z.string().describe("The project ID"),
    articles: z
      .array(
        z.object({
          title: z.string().describe("Title, plain text"),
          body: z.string().describe("Body, HTML. <img> tags with public http(s) addresses are copied into AnnounceKit."),
          summary: z.string().optional().describe("Short summary shown in lists and search"),
          slug: z
            .string()
            .optional()
            .describe(
              "The article's old slug: lowercase letters, numbers and dashes, at most 200 characters. An existing slug " +
                "is not written again (status exists)."
            ),
          folder_path: z
            .array(z.string())
            .optional()
            .describe("One or two folder names: the old category, then the old section. Omit for no folder."),
          seo_title: z.string().optional().describe("SEO page title"),
          seo_description: z.string().optional().describe("SEO meta description"),
        })
      )
      .describe(`The articles to import, 1-${MAX_ARTICLES}`),
    publish: z
      .boolean()
      .optional()
      .describe("true publishes every created article (needs Publish & send; ask the user first). Default false: drafts."),
  },
  handler: async ({ project_id, articles, publish = false }, { client }) => {
    if (articles.length === 0) throw new ValidationError(`articles is empty. Send 1-${MAX_ARTICLES} articles.`);
    if (articles.length > MAX_ARTICLES) {
      throw new ValidationError(
        `import_articles takes at most ${MAX_ARTICLES} articles per call; got ${articles.length}. Split them into batches of ${MAX_ARTICLES}.`
      );
    }

    const variables = { project_id, articles, publish };
    const size = bytes({ query: IMPORT_MUTATION, variables });
    if (size > MAX_REQUEST_BYTES) {
      const tooBig = articles.findIndex((a) => bytes({ query: IMPORT_MUTATION, variables: { project_id, articles: [a], publish } }) > MAX_REQUEST_BYTES);
      throw new ValidationError(
        tooBig >= 0
          ? `Nothing was imported. Article ${tooBig + 1} alone is larger than the 1 MB a request can carry; shorten its body.`
          : `Nothing was imported. These ${articles.length} articles make a request of about ${Math.ceil(size / 1024)} KB, ` +
            "over the 1 MB a request can carry. Send fewer articles per call."
      );
    }

    const data = await client.graphql<{ importKnowledgeBaseArticles: { articles: ImportResult[] } }>(IMPORT_MUTATION, variables);
    const results = data.importKnowledgeBaseArticles.articles;

    const rows = results.map((r, i) => ({
      position: i + 1,
      title: articles[i]?.title ?? "",
      status: r.status,
      ...(r.article_id ? { article_id: String(r.article_id), edit_url: kbEditUrl(String(r.article_id)) } : {}),
      ...(r.slug ? { slug: r.slug } : {}),
      ...(r.error ? { error: r.error } : {}),
      ...(r.images_copied ? { images_copied: r.images_copied } : {}),
      ...(r.images_not_copied?.length ? { images_not_copied: r.images_not_copied } : {}),
    }));
    const count = (status: ImportResult["status"]) => results.filter((r) => r.status === status).length;
    const failed = count("failed");
    const imagesNotCopied = results.reduce((n, r) => n + (r.images_not_copied?.length ?? 0), 0);

    const notes: string[] = [];
    if (failed) {
      notes.push(
        `${failed} article(s) failed: tell the user which ones and why, fix them and send them again (with slugs, a ` +
          "resend writes nothing twice)."
      );
    }
    if (imagesNotCopied) {
      notes.push(
        `${imagesNotCopied} picture(s) were not copied and still point at their old address: tell the user which ` +
          "articles they are in, so they can be replaced in the editor (edit_url) before the old site goes away."
      );
    }

    return {
      created: count("created"),
      exists: count("exists"),
      failed,
      publish,
      articles: rows,
      ...(notes.length ? { note: notes.join(" ") } : {}),
    };
  },
});
