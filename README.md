# AnnounceKit MCP Server

Connect AI clients (Claude, ChatGPT, Cursor, …) to [AnnounceKit](https://announcekit.app)
over the [Model Context Protocol](https://modelcontextprotocol.io): changelog
posts, the Knowledge Base, feature requests and the roadmap, in-app messages and
NPS surveys, your audience and analytics, all through AnnounceKit's GraphQL API.

It runs two ways:

- **Hosted (HTTP):** nothing to install. You log in to AnnounceKit and approve
  the connection, or pass a token as a header. A login connection reaches every
  workspace you belong to, at your role.
- **Local (stdio):** run it on your machine with your own token. A token works
  only in the workspace it was created in.

---

## What decides whether a call works

The AnnounceKit API decides every call, per workspace; this server passes its
answer on. Three things count:

- **Permission areas** of the token or app connection, each at none, read or
  write: Posts & templates, Publish & send, Knowledge Base, Feature requests &
  roadmap, Analytics (read only), People data and Workspace setup. A token's
  areas are picked when it is created; an app connection's on the consent
  screen. The Delete area is never used by this server. The workspace's API
  settings can lower these for every token and connection.
- **The member's role.** A token or connection acts as the member who created
  it, at their role. If that member loses access, it stops working.
- **The workspace's plan and products.** For example: targeting needs
  Segmentation; pin, expiry and a later date need Post Customization; other
  languages need Multi-language; widget colours need Themes; importing people
  needs user tracking; a roadmap has at most 5 stages; labels come from the same
  workspace. In-app message, NPS, feature request, roadmap and Knowledge Base
  tools need that product. A refusal says which rule it hit.

`get_workspace` shows the plan's capabilities, the products and what this
connection may do there; the model calls it before writing. The tool list is
filtered: a tool is listed only when the connection has the areas it needs in
at least one workspace and, for a product's tools, one of them has the product.
A tool that is not listed answers with what it needs. A change shows at the
client's next tool list (hosted: within a minute; local: after a restart).

## Rules every tool follows

- **Drafts first.** Posts, in-app messages, NPS surveys and Knowledge Base
  articles are created as drafts. Going live is a separate call (`publish_post`,
  `schedule_post`, `publish_article`, or `import_articles` with `publish: true`),
  made only when the user asks.
- **Email only when asked.** An email cannot be taken back. A post is emailed
  only when the call passes `email_subscribers: true`; before that the model runs
  the same call with `dry_run: true`, tells the user how many subscribers it
  reaches and waits for a yes. If the post's email switch is already on and the
  call leaves `email_subscribers` out, nothing is saved and the answer gives the
  count; `false` publishes without it. A post already emailed is not emailed again.
- **Nothing is deleted.** There are no delete tools; deletions stay in the
  dashboard. `archive_post` takes a post down (`unarchive_post` brings it back as
  a draft), and `update_article` with `archived: true` takes an article down.
- **Replies by email** (`reply_feature_request`) need the workspace's own email
  sender, and the model names the recipients and waits for a yes.
- **In-app messages are a banner or a pop-up.** The widget does not show Modal
  messages: an older one can be changed, paused or archived, never taken live.

---

## Use it hosted (no install)

### Claude (claude.ai and the desktop app)

Open **Settings → Connectors**, find **AnnounceKit**, click **Connect**, then log
in to AnnounceKit and approve. If AnnounceKit is not listed for you, click **Add
custom connector**, enter `https://mcp.announcekit.app/mcp`, then connect.

### Other clients

Add `https://mcp.announcekit.app/mcp` as a custom / remote MCP server. The client
sends you to AnnounceKit to log in and approve; no token to copy. In ChatGPT,
remote servers need Developer Mode. Review or remove connections under
**Settings → API → Connected apps** (each user can connect up to 10 apps).

### With a token

A client that expects a token instead of the login flow passes it as a Bearer
header (`Authorization: Bearer ak_pat_…`). For Claude Code:

```bash
claude mcp add --transport http announcekit https://mcp.announcekit.app/mcp \
  --header "Authorization: Bearer ak_pat_…"
```

### Get a token

**Settings → API → API tokens** (Administrators and Managers). Pick the
permission areas and, if you like, an expiry. For an assistant, Posts & templates
with write is usually enough; add Publish & send only if it should publish or
send. The token starts with `ak_pat_` and is shown once.

---

## Use it locally (stdio)

Requires **Node 22+** and a token.

```bash
npm install -g announcekit-mcp     # or: npx announcekit-mcp
```

Register it with your client. Example for Claude Code:

```bash
claude mcp add announcekit \
  --env ANNOUNCEKIT_TOKEN=ak_pat_… \
  -- npx announcekit-mcp
```

### Environment variables

| Variable                  | Required | Default                     | Notes                                          |
| ------------------------- | -------- | --------------------------- | ---------------------------------------------- |
| `ANNOUNCEKIT_TOKEN`       | yes      | —                           | your `ak_pat_…` access token                   |
| `ANNOUNCEKIT_API_URL`     | no       | `https://announcekit.app`   | override for self-hosted / staging             |
| `ANNOUNCEKIT_GRAPHQL_PATH`| no       | `/gq/v2`                    | GraphQL path                                   |

See [.env.example](.env.example).

---

## Tools (59)

**Read (28):** `list_projects`, `get_workspace`, `list_labels`, `list_widgets`,
`get_widget`, `get_portal`, `list_posts`, `get_post`, `list_post_templates`,
`get_post_stats`, `get_overview`, `get_post_performance`, `get_post_status_summary`,
`list_feedback`, `list_activities`, `list_opens`, `get_nps`, `list_nps_answers`, `list_segments`,
`list_external_users`, `get_external_user`, `list_feeds`, `list_feature_requests`,
`get_feature_request`, `list_roadmap`, `list_kb_folders`, `list_articles`,
`get_article`

**Write / create / update (31):** `save_label`, `update_widget`, `create_post`, `update_post`,
`publish_post`, `schedule_post`, `update_post_locale`, `prepare_image_upload`,
`duplicate_post`, `archive_post`, `unarchive_post`, `save_post_template`,
`create_in_app_message`, `update_in_app_message`, `create_nps_survey`,
`update_nps_survey`, `create_feature_request`,
`update_feature_request`, `comment_feature_request`, `reply_feature_request`,
`merge_feature_requests`, `create_roadmap_item`,
`update_roadmap_item`, `create_roadmap_status`, `import_external_users`,
`save_segment`, `save_kb_folder`, `create_article`, `update_article`,
`publish_article`, `import_articles`

**Lists** take filters so a report is one call, not a page crawl. Dates are
`YYYY-MM-DD`, whole days in UTC, `until` inclusive; `limit` is 1-50 (default 20).
Paged results carry `page`, `pages` and `has_more`.

- `list_posts`: `type` (`post`, the default, `in_app`, `nps`, or `all` for posts
  and in-app messages), `status`, `label_ids`, `query`.
- `list_activities`: `since` / `until`, `types`, `person_id`, `search`, `limit`.
- `list_feedback`: `since` / `until`, `limit`.
- `list_opens` (who opened the widget or visited the portal; signed-in people,
  13 months back): `since` / `until`, `types`, `person_id`, `search`.
- `list_feature_requests` (20 a page): `query`, `state` (`pending`, `approved`,
  `internal`, `archived`), `label_ids`, `since` / `until`.
- `list_external_users`: see [Audience](#audience).
- `list_roadmap` returns every column and item (up to 250) in one answer.

### Posts and publishing

`create_post` and `update_post` handle changelog posts: languages, labels,
targeting, `pin`, `expire_at`, `boosters`, widgets, `kb_article_ids` (replaces the
linked articles; `[]` clears them). `update_post` changes only what is sent;
`update_post_locale` writes one language. `duplicate_post` makes a draft copy as the dashboard does.

`publish_post` and `schedule_post` take `email_subscribers`, `pin`, `expire_at`
(null removes it) and `boosters` (`bar`, `modal`, `popup`: the dashboard's Bar,
Modal and Pop-up; an empty list removes them). All times are UTC. With
`dry_run: true` they save nothing and answer a summary: when the post goes live,
the channels it reaches, how many subscribers the email reaches, the email
allowance, pin, expiry, languages and plain warnings. Every real publish answers
the same summary, and `get_post` gives it for a draft. `published` / `scheduled`
say what happened, not what was asked. `publish_post` on a live post keeps its
date and applies only the options passed.

### In-app messages and NPS surveys

`create_in_app_message` makes a banner or pop-up draft (title, text, `show`,
dates, targeting, and a link for a banner); `create_nps_survey` makes a survey
draft (the question, `ask_reason` and the follow-up, `show`, dates, targeting,
and `identified_only`: only visitors the app names with a user ID see it).
`update_in_app_message` and `update_nps_survey` change them, or pause them with
`paused: true`. Both go live with `publish_post` / `schedule_post`; editing a
live one also needs Publish & send. Appearance stays as set in the dashboard.

The widget shows one live message per kind, and one live survey, at a time: the
newest one the visitor's targeting matches (for messages, changelog posts with the
same booster count too). A new one takes the place of the one running, so the tools
name it, and who sees the new one, before it goes live. In a workspace without
NPS its surveys stay paused.

`get_nps` gives the score, promoters, passives and detractors (counts and
percentages) and, with `since` / `until`, the score per day, for one survey or
all; with no answers it gives no score. `list_nps_answers` lists the answers,
10 a page.

### Knowledge Base

| Tool              | What it does                                                              | Needs                          |
| ----------------- | ------------------------------------------------------------------------- | ------------------------------ |
| `list_kb_folders` | the folder tree: name, description, parent, number of articles            | Knowledge Base read            |
| `list_articles`   | 20 a page, filters `folder_id` (`none`), `status`, `label_id`, `query`, `updated_since` / `updated_until`; no bodies | Knowledge Base read |
| `get_article`     | one article in every language, status, folder, labels, slug, SEO, views, `url`, `edit_url` | Knowledge Base read |
| `save_kb_folder`  | create, rename or move a folder (two levels at most)                      | Knowledge Base write           |
| `create_article`  | a new draft in the default language                                       | Knowledge Base write           |
| `update_article`  | changes only what is sent; `locale` writes another enabled language; `archived` | Knowledge Base write     |
| `publish_article` | publishes a draft now, or schedules it with `publish_at`                  | Knowledge Base write + Publish & send |
| `import_articles` | up to 25 articles in one call, with folders and images                    | Knowledge Base write (+ Publish & send for `publish: true`) |

Editing, archiving or unpublishing a live or scheduled article also needs
Publish & send.

**Moving a help centre:** the model reads the old help centre with its own tools
and sends batches of up to 25 articles to `import_articles`, one call at a time
(a request is at most about 1 MB, so long bodies mean fewer per call). Each
article keeps its old slug: one whose slug exists answers `exists` and is not
written again, so a batch that ended without a result can be resent.
`folder_path` is the old category, then the old section; folders are matched by
name and created when missing. Each result says `created`, `exists` or `failed`
and names pictures that were not copied. A workspace can import at most 500
articles and copy 1,500 images an hour.

### Feature requests and roadmap

`get_feature_request` reads one request in every language, with its labels,
roadmap item, comments (public and internal, at most 50) and email replies.
`create_feature_request` creates an approved request unless `is_approved: false`
or `is_internal: true` is sent. `update_feature_request` and `update_roadmap_item`
change only what is sent. A request cannot be set back to pending (`approved:
false` is refused; archive it instead), and archiving also approves it.

A request's place on the roadmap is the item it is linked to:
`update_feature_request` takes `roadmap_item_id`, and `create_roadmap_item` takes
`feature_request_id`, as the dashboard's Move to roadmap does. `update_roadmap_item`
with `status_id` moves the item to the end of that column. A roadmap item's
summary is at most 4,000 characters.

`comment_feature_request` adds a `public` (the default) or `internal` comment
without email. `reply_feature_request` emails the `author` (the default),
`commentators` or `upvoters`, each address once; `subject` is required and the
text is 1-3,000 characters. The same reply to the same group within 60 minutes
reaches only the people not emailed yet. `merge_feature_requests` moves the
votes and comments of `duplicate_id` to `keep_id` and removes the duplicate; it
cannot be undone, so the model names both and waits for a yes.

### Analytics

`get_overview` returns the dashboard's Overview page for 7, 30 or 90 days
(`daily: true` adds per-day rows). `get_post_performance` returns one post's
all-time channel numbers, email detail, and views by source and reactions for a
range. `get_post_stats` ranks posts by views over a range (up to 6 months);
`get_post_status_summary` counts live, scheduled, draft and expired posts. A
null number is not known (never emailed, the channel does not apply, analytics
did not answer), never 0.

### Audience

`list_external_users` filters combine, and every one must hold:

- `search`: name, email or user id (the dashboard's Audience search box).
- `segment`: a saved segment's title from `list_segments`.
- `where`: conditions `{field, operator, value}`. Operators: `equals`,
  `not equals`, `contains`, `not contains`, `starts with`, `ends with`,
  `is set`, `is not set`, `greater`, `lesser`. Fields are the `segment_fields`
  of `list_segments` or the built-in `user_id`, `user_name`, `user_email`,
  `seen_at`, `created_at`, `$country`, `$locale`, `$os`. For `seen_at` and
  `created_at`, `greater` / `lesser` take a number of days.
- `seen_since` / `created_since`: `YYYY-MM-DD`.

`save_segment` takes the same conditions as `rules`, in an `all` or `any` group,
with at most one more level of groups; `list_segments` returns saved segments in
that shape. A title is 1 to 64 characters; an existing title is refused unless
`overwrite: true`. A saved segment takes whole days for `seen_at` and
`created_at`. Changing a segment does not change posts already targeted with it.

```jsonc
// People named or mailed "acme" seen this month
{ "search": "acme", "seen_since": "2026-12-01" }
// People in a saved segment on the pro plan
{ "segment": "Beta testers", "where": [{ "field": "plan", "operator": "equals", "value": "pro" }] }
// save_segment: pro or team plan, in Germany or Austria
{ "title": "DACH paid", "rules": { "all": [
  { "any": [{ "field": "plan", "operator": "equals", "value": "pro" },
            { "field": "plan", "operator": "equals", "value": "team" }] },
  { "any": [{ "field": "$country", "operator": "equals", "value": "DE" },
            { "field": "$country", "operator": "equals", "value": "AT" }] }
] } }
```

On very large audiences a filtered list and its total cover only people seen in
the last 90 days (`limited_to_days`) and the total stops at a cap
(`count_capped`). A search too broad answers that it timed out; add a filter or
a date. A `total` of null was not counted, it is not 0.

`import_external_users` adds or updates up to 100 people per call; fields not
sent are kept. `subscribe` is required: `true` subscribes everyone in the call to
the workspace's emails, so the model asks first. Every address is checked before
anything is saved.

### Workspace, labels, widgets and portals

`get_workspace` returns the workspace's languages, plan capabilities, products,
this connection's access and limits, and with Workspace setup read the email
digest settings (read-only). `list_labels` returns `applies_to` for each label
(`posts`, `feature_requests`, `roadmap`, `articles`); `save_label` on an update
changes only the flags sent and keeps the rest, and a new label is usable
everywhere the workspace's products allow unless a flag turns it off.

`get_widget` returns a widget's setup as the dashboard shows it (no raw options
or custom CSS). `update_widget` changes a widget's `name`, and on a modern-layout
widget its `greeting`, `description` and palette `colors` (hex); only the keys
sent change, and colours need Themes (`widget_themes`). `get_portal` returns a
portal's address, custom domain, colour, description, theme and privacy flags;
portals are changed in the dashboard.

### Images

An `<img>` with a public URL in a post or article body, and a post's
`cover_image_url`, are copied into AnnounceKit when it is saved (up to 10 per
call). A file on your computer goes through `prepare_image_upload` (a one-time
upload link and a ready `curl` command). A picture pasted into a chat cannot
reach the tools: give a public URL, upload it, or add it in the editor through
the `edit_url` every post tool returns.

---

## Develop

Requires **Node 24** to build.

```bash
npm install
npm run build           # tsc -> dist/
npm run dev             # stdio entry, watch (tsx)
npm run dev:http        # hosted HTTP entry on :8080
npm run typecheck
npm test
```

Architecture: TypeScript, ESM, isolated package (no main-product code). Layered,
one tool per file under `src/tools/`. Two entry points share one `buildServer()`
factory — `src/index.ts` (stdio, one token from env) and `src/http.ts` (hosted,
per-request Bearer token, stateless).

Adding a tool = one file under `src/tools/` + one line in `src/tools/index.ts`
+ its permission needs in `src/core/toolAccess.ts` + its name in this README.
Each tool declares the MCP hints `readOnlyHint`, `destructiveHint` and
`openWorldHint` (`annotations`); the README's Read and Write lists follow
`readOnlyHint`, and `npm test` checks them against the code.

### Running the hosted variant

`Dockerfile` builds the hosted image: it runs `dist/http.js`, listens on
`:8080`, and serves `GET /health` for load-balancer / container probes. It reads
`ANNOUNCEKIT_API_URL` (defaults to production), `PORT` and, optionally,
`OPENAI_APPS_CHALLENGE_TOKEN` (served as plain text at
`/.well-known/openai-apps-challenge` for the ChatGPT app directory's domain
check; the route answers 404 when unset) from the environment;
each request authenticates with its own `Authorization: Bearer` token, so the
process is stateless and scales horizontally.

```bash
docker build -t announcekit-mcp .
docker run -p 8080:8080 -e ANNOUNCEKIT_API_URL=https://announcekit.app announcekit-mcp
```

---

## Publishing to the MCP Registry

Nothing publishes automatically. Run this by hand after a release that changes
`version` in `package.json` or the hosted endpoint URL.

`server.json` describes this server for the
[MCP Registry](https://registry.modelcontextprotocol.io): the hosted endpoint
and the npm package. The registry checks that the npm package's `mcpName`
equals the `name` in `server.json`, so the npm version must be published first.

1. Make both `version` fields in `server.json` equal `version` in
   `package.json` (and update the remote URL if the endpoint moved).
2. Publish the package to npm: `npm publish`.
3. Log in to the registry. Publishing under the `io.github.announcekit/`
   namespace needs an Owner of the `announcekit` GitHub organization and a
   personal access token that can read org membership (classic PAT with
   `read:org`); plain `mcp-publisher login github` only reaches your personal
   namespace:
   `mcp-publisher login github --token <PAT>`
4. Check and publish: `mcp-publisher validate`, then `mcp-publisher publish`.

Install the CLI with `brew install mcp-publisher` (or from the registry's
GitHub releases).

---

## License

MIT
