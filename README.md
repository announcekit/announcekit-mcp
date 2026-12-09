# AnnounceKit MCP Server

Connect AI clients (Claude, ChatGPT, Cursor, …) to [AnnounceKit](https://announcekit.app)
over the [Model Context Protocol](https://modelcontextprotocol.io). Manage posts,
view stats, triage feedback and feature requests, work the roadmap, write and
import Knowledge Base articles — all through
AnnounceKit's GraphQL API, scoped to a single project by an access token.

It runs two ways:

- **Local (stdio):** run it on your machine with your own token — great for a
  personal setup in Claude Desktop / Cursor / Claude Code.
- **Hosted (HTTP):** nothing to install. In Claude, connect AnnounceKit from the
  connector directory; other clients add our hosted endpoint. You log in to
  AnnounceKit and approve, or pass a token as a header.

This server is **read + create/update only**. It exposes **no delete
operations**; those stay dashboard-only by design. A post can be archived
instead (`archive_post`) and brought back as a draft (`unarchive_post`); a
Knowledge Base article is archived with `update_article` (`archived: true`).

---

## Get a token

Create a project-scoped access token in AnnounceKit:
**Settings → API Tokens** (owner/manager only). Tokens look like `ak_pat_…` and
carry a scope:

| Scope   | Can do                                            |
| ------- | ------------------------------------------------- |
| `read`  | queries only (the 28 read tools)                  |
| `write` | read + create/update (all 59 tools, no deletes)   |

A token acts on behalf of its creator; if that member loses access to the
project, the token stops working — recreate it to replace.

---

## Use it hosted (no install)

### Claude (claude.ai and the desktop app)

Open **Settings → Connectors**, find **AnnounceKit**, click **Connect**, then log
in to AnnounceKit and approve.

### Other clients (custom connector)

For clients without a directory entry (or if AnnounceKit is not listed for you),
add `https://mcp.announcekit.app/mcp` as a custom connector / remote MCP server.
The client sends you to AnnounceKit to log in and approve; no token to copy.

### With a token

A client that expects a token instead of the login flow passes it as a Bearer
header. For Claude Code:

```bash
claude mcp add --transport http announcekit https://mcp.announcekit.app/mcp \
  --header "Authorization: Bearer ak_pat_…"
```

Any MCP client that supports Streamable HTTP works the same way — set the URL and
the `Authorization: Bearer` header.

---

## Use it locally (stdio)

Requires **Node 22+**.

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

Lists take filters so a report is one call, not a page crawl: `list_activities`
takes `since` / `until`, `types`, `person_id`, `search` and `limit`;
`list_feedback` takes `since` / `until` and `limit`; `list_external_users` takes
`search`, `segment`, `where`, `seen_since`, `created_since` and `limit` (see
[Audience filters](#audience-filters)); `list_posts` takes `type` (`post`,
the default, `in_app`, `nps`, or `all` for posts and in-app messages), `status`
and `label_ids`; `list_opens` (who opened the widget or visited the portal,
signed-in people, 13 months back) takes `since` / `until`, `types`, `person_id`
and `search`; `list_feature_requests` takes `query`, `state` (`pending`,
`approved`, `internal`, `archived`: the dashboard's filters), `label_ids` and
`since` / `until`. Dates are `YYYY-MM-DD`, whole days in UTC, `until` inclusive;
`limit` is 1-50 (default 20). Paged results carry `page`, `pages` and `has_more`;
`list_feature_requests` returns 20 requests a page. `list_roadmap` returns every
column and item (up to 250) in one answer.

**Analytics:** `get_overview` returns the dashboard's Overview page for 7, 30 or 90
days (`daily: true` adds per-day rows); `get_post_performance` returns one post's
all-time channel numbers, email detail, and views by source and reactions for a
range. Both read the app's cached Overview and post queries. A null number is not
known (never emailed, the channel does not apply, analytics did not answer), never 0.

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

**Feature requests and roadmap:** `get_feature_request` reads one request with
every language, its labels, the roadmap item it is linked to, its comments
(public and internal, newest first, at most 50) and the replies sent by email.
`update_feature_request` and `update_roadmap_item` change only the fields that
are sent and keep the rest (labels, other languages, the roadmap link, the
item's position). A request's place on the roadmap is the item it is linked to:
`update_feature_request` takes `roadmap_item_id`, and `create_roadmap_item`
takes `feature_request_id` to create an item and link the request, as the
dashboard's Move to roadmap does. `update_roadmap_item` with `status_id` moves
the item to the end of that column. `comment_feature_request` takes `status`:
`public` (the default, shown on the portal) or `internal` (team only).
As in the dashboard, `create_feature_request` creates a request approved unless
`is_approved: false` is sent, a request cannot be set back to pending (archive
it instead), and archiving also approves it. A roadmap item's summary is at most
4,000 characters.
`merge_feature_requests` moves the votes and comments of `duplicate_id` to
`keep_id` and removes the duplicate; it cannot be undone, so the tool asks the
model to name both requests and wait for a yes. The API refuses merge for a
legacy `write` token.

The tool list depends on the connection: a tool is listed only when the token
or connected app has the permissions it needs in at least one of its
workspaces, and, for in-app message, feature request, roadmap, NPS and
Knowledge Base tools, one of them has that product. A `read` token lists the 28 read tools at most. A tool that is
not listed answers with the permission it needs. A permission change shows at
the client's next tool list (hosted server: within a minute; local: after a restart).

**Widgets and portals:** `get_widget` returns a widget's setup as the dashboard
shows it (texts, colours, landing page, tabs and sections; no raw options or
custom CSS). `update_widget` changes a widget's `name`, and on a modern-layout
widget its header `greeting`, `description` and palette `colors` (`primary`,
`secondary`, `background`, `card_background`, `text`; hex). Only the keys sent
change; every other option stays exactly as it was. Colours need the plan's
Themes capability (`widget_themes` in `get_workspace`). Classic-layout texts and
colours, and every other widget setting, stay in the dashboard. `get_portal`
returns a portal's address, custom domain, website, colour, description, theme
and privacy flags; it never returns the injected script, IP lists or sign-in
secrets. Portal settings are changed in the dashboard.

**Labels:** `list_labels` returns `applies_to` for each label (`posts`,
`feature_requests`, `roadmap`, `articles`). `save_label` on an update changes
only the `applies_to_*` flags that are sent; a new label is usable everywhere
unless a flag turns it off, and never on a product the workspace does not have.

**Email digest:** with Workspace setup read, `get_workspace` includes
`email_digest`: on or off, interval, send day, included and filtered labels,
segmented posts, content, whether a digest is pending and the last send date.
It is read-only; the digest is changed in the dashboard.

Every tool declares the MCP hints `readOnlyHint`, `destructiveHint` and
`openWorldHint` in its own file (`annotations`).

**Publish options:** `publish_post` and `schedule_post` take `email_subscribers`,
`pin`, `expire_at` (null removes it) and `boosters` (`bar`, `modal`, `popup`: the
dashboard's Bar, Modal and Pop-up; an empty list removes them). `create_post` and
`update_post` take `pin`, `expire_at` and `boosters`; email is set only on publish
and schedule. All times are UTC. `publish_post` on a post that is already live
keeps its date and applies only the options passed.

**What will happen:** `publish_post` and `schedule_post` with `dry_run: true` save
nothing and answer a summary: when the post goes live, the channels it reaches
(widget, changelog page, email, boosters), how many subscribers the email reaches
and the workspace total, the email allowance, pin, expiry, languages and plain
warnings. Every real publish and schedule answers the same summary, and `get_post`
gives it for a draft. `published` / `scheduled` say what happened after the save,
not what was asked.

**In-app messages:** `create_in_app_message` makes a banner or pop-up as
a draft (title, text, `show`, dates, targeting, and a link for a banner: a
pop-up has none); `update_in_app_message` changes it, or pauses it with
`paused: true`. Appearance stays as set in the dashboard. `create_post` and
`update_post` handle changelog posts only. The widget shows one live message per
kind at a time: the newest one the visitor's targeting matches, changelog posts
with the same booster included. Publishing a new one takes the place of the one
running, and one without targeting reaches every visitor of the widget at once,
so the tools name both before it goes live. The widget does not show Modal
messages: an older one is listed with kind `modal` and can be archived, but
`publish_post`, `schedule_post` and `update_in_app_message` with
`paused: false` refuse it.

**NPS surveys:** `create_nps_survey` makes a survey as a draft (the question,
`ask_reason` and the follow-up question, `show`: `until_answered`,
`until_closed` or `once`, dates, targeting); `update_nps_survey` changes it, or
pauses it with `paused: true`. Appearance stays as set in the dashboard. The
widget shows one live survey at a time, the newest one the visitor's targeting
matches: publishing a new one takes the place of the one running, so the tools
name it, and who sees the new one, before it goes live. In a workspace without
NPS (on its plan or as an add-on) its surveys stay paused: `publish_post`,
`schedule_post` and `update_nps_survey` with `paused: false` refuse them.
`get_nps` gives the score, the promoters, passives and detractors (counts and
percentages) and, with `since` / `until`, the score per day, for one survey or
all of them; with no answers it says so and gives no score. `list_nps_answers`
lists the answers (score, reason, who, when), 10 a page.

### Knowledge Base

Listed only when a workspace the connection reaches has the Knowledge Base.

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

Articles are created as drafts; publishing (`publish_article`, or
`import_articles` with `publish: true`) happens only when the user asks. There
is no delete: `update_article` with `archived: true` takes an article off the
portal and `archived: false` brings it back. Editing, archiving or unpublishing
a live or scheduled article also needs Publish & send; the API refuses it
otherwise and the tool passes its sentence on. Outside images in
`create_article` and `update_article` bodies are copied as in posts (up to 10
per call). `create_post` and `update_post` take `kb_article_ids` (replaces the
post's linked articles; `[]` clears them; left out keeps them), and `get_post`
returns the linked articles.

#### Moving a help centre

`import_articles` writes up to 25 articles per call in the workspace's default
language. Each article has `title`, `body` (HTML) and optionally `summary`,
`slug`, `folder_path`, `seo_title` and `seo_description`. The model:

1. reads the old help centre with its own tools;
2. sends batches of up to 25, one call at a time (a second import in the same
   workspace is refused while one runs; a request is at most about 1 MB, so
   long bodies mean fewer articles per call);
3. gives every article its old slug: an article whose slug already exists is
   not written again and answers `exists`, so a repeated batch writes nothing
   twice (resend a batch whose call ended without a result);
4. sets `folder_path` to the old category, then the old section; folders are
   matched by name (case ignored) and created when missing;
5. reads each result (`created`, `exists` or `failed` per article, in the order
   sent) and tells the user which articles failed and which pictures were not
   copied.

Images in bodies (`<img>` with a public http(s) address) are copied into
AnnounceKit by the API; a picture that cannot be fetched keeps its address and
is named in that article's result. A workspace can import at most 500 articles
and copy 1,500 images an hour. Articles are drafts unless `publish: true`;
before that, the model tells the user how many articles go live and waits for
a yes.

### Publishing with email

An email cannot be taken back. The tools never send one that the call did not ask
for: if the post's email switch is already on (set in the dashboard) and the call
leaves `email_subscribers` out, nothing is saved and the answer says how many
subscribers it would reach. Pass `true` to send it, or `false` to publish without
it (the switch is turned off). Before sending, run `dry_run`, tell the person the
number, and send only after they agree. A post that was already emailed is not
emailed again.

`reply_feature_request` emails a reply to the request's author (`to: author`, the
default), or to every person with an email who commented on it
(`commentators`) or voted for it (`upvoters`), each address once. `subject` is
required and the text is 1-3,000 characters. Before sending, the model tells the
person who receives it (with the counts from `get_feature_request`) and waits
for a yes. The same subject and text to the same group within 60 minutes reaches
only the people not emailed yet.

### Audience filters

`list_external_users` filters combine, and every one must hold:

- `search`: text matched against name, email and user id (the dashboard's
  Audience search box).
- `segment`: a saved segment's title from `list_segments`.
- `where`: conditions `{field, operator, value}`. Operators: `equals`,
  `not equals`, `contains`, `not contains`, `starts with`, `ends with`,
  `is set`, `is not set`, `greater`, `lesser`. Fields are the `segment_fields`
  of `list_segments` or the built-in `user_id`, `user_name`, `user_email`,
  `seen_at`, `created_at`, `$country`, `$locale`, `$os`. For `seen_at` and
  `created_at`, `greater` / `lesser` take a number of days.
- `seen_since` / `created_since`: `YYYY-MM-DD`.

`save_segment` takes the same conditions as `rules`, in an `all` (every item
holds) or `any` (one holds) group, with at most one more level of groups.
`list_segments` returns saved segments in that shape. A segment title is 1 to
64 characters, and a saved segment takes whole days for `seen_at` and
`created_at` (`list_external_users` also takes fractions).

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
(`count_capped`). A search too broad for the audience answers that it timed out;
add a filter or a date. A `total` of null was not counted, it is not 0.

`import_external_users` adds or updates up to 100 people per call. A person's
fields that are not sent are kept. `subscribe` is required: `true` subscribes
everyone in the call to the workspace's emails, so the model asks first;
`false` subscribes nobody. Every address is checked before anything is saved.
`save_segment` refuses an existing title unless `overwrite: true`; changing a
segment does not change posts already targeted with it.

**Images in posts:** an `<img>` with a public URL in a post body, and
`cover_image_url`, are copied into AnnounceKit when the post is saved. A file on
your computer goes through `prepare_image_upload` (a one-time upload link and a
ready `curl` command). A picture pasted into a chat cannot reach the tools: add
it in the editor through the `edit_url` every post tool returns.

---

## Develop

Requires **Node 24** to build.

```bash
npm install
npm run build           # tsc -> dist/
npm run dev             # stdio entry, watch (tsx)
npm run dev:http        # hosted HTTP entry on :8080
npm run typecheck
```

Architecture: TypeScript, ESM, isolated package (no main-product code). Layered,
one tool per file under `src/tools/`. Two entry points share one `buildServer()`
factory — `src/index.ts` (stdio, one token from env) and `src/http.ts` (hosted,
per-request Bearer token, stateless).

Adding a tool = one file under `src/tools/` + one line in `src/tools/index.ts`.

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
