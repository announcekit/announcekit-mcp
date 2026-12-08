#!/usr/bin/env node
/**
 * http.ts — HOSTED entry point (multi-tenant, Streamable HTTP transport).
 *
 * Runs as a long-lived service (e.g. mcp.announcekit.com). Unlike stdio, MANY
 * customers hit the same process, each authenticating with their OWN token via
 * the Authorization header. So auth + client are built PER REQUEST, and we run
 * statelessly: a fresh MCP server per request. One endpoint serves both the
 * 2026-07-28 protocol and 2025-era clients (initialize, then tools/list, ...).
 */

import { createHash } from "node:crypto";
import express from "express";
import {
  type AuthInfo,
  createMcpHandler,
  MissingRequiredClientCapabilityError,
  UnsupportedProtocolVersionError,
} from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";

import { loadConfig } from "./config.js";
import { AuthError, RateLimitError } from "./core/errors.js";
import { TokenAuthProvider } from "./client/auth.js";
import { AnnouncekitClient } from "./client/announcekitClient.js";
import { buildServer, type HiddenCall, hiddenCall, TOOL_COUNT } from "./server.js";
import type { ToolContext } from "./core/tool.js";
import { type AccessSummary, fetchAccess } from "./core/toolAccess.js";

const config = loadConfig();
const PORT = Number(process.env.PORT ?? 8080);

const app = express();
app.use(express.json({ limit: "4mb" }));

// Health check for the load balancer / k8s probes.
app.get("/health", (_req, res) => {
  res.json({ ok: true, tools: TOOL_COUNT });
});

// External base URL of THIS MCP server, derived from the request so it works
// behind a load balancer (honors x-forwarded-*).
function externalBase(req: express.Request): string {
  const proto = String(req.headers["x-forwarded-proto"] ?? req.protocol ?? "https").split(",")[0];
  const host = req.headers["x-forwarded-host"] ?? req.headers.host;
  return `${proto}://${host}`;
}

const resourceMetadataUrl = (req: express.Request) => `${externalBase(req)}/.well-known/oauth-protected-resource`;

// OAuth 2.0 Protected Resource Metadata (RFC 9728): tells MCP clients which
// authorization server to use (the AnnounceKit app — config.apiBaseUrl).
app.get("/.well-known/oauth-protected-resource", (req, res) => {
  res.json({
    resource: `${externalBase(req)}/mcp`,
    authorization_servers: [config.apiBaseUrl],
  });
});

// ChatGPT app directory domain check: serve the challenge token exactly, as
// plain text. 404 until OPENAI_APPS_CHALLENGE_TOKEN is set.
app.get("/.well-known/openai-apps-challenge", (_req, res) => {
  const token = process.env.OPENAI_APPS_CHALLENGE_TOKEN;
  if (!token) {
    res.sendStatus(404);
    return;
  }
  res.type("text/plain").send(token);
});

// One single-line JSON log entry on stderr (no stack traces).
function log(level: "warn" | "error", msg: string, fields: Record<string, unknown> = {}): void {
  console.error(JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields }));
}

function rpcError(res: express.Response, status: number, code: number, message: string): void {
  res.status(status).json({ jsonrpc: "2.0", error: { code, message }, id: null });
}

function bearer(req: express.Request): string | null {
  const h = req.header("authorization") ?? "";
  return h.startsWith("Bearer ") ? h.slice("Bearer ".length).trim() : null;
}

function unauthorized(req: express.Request, res: express.Response): void {
  // Point the client at our resource metadata so it can discover the OAuth
  // authorization server and start the flow (RFC 9728 / MCP authorization).
  res.set("WWW-Authenticate", `Bearer resource_metadata="${resourceMetadataUrl(req)}"`);
  res.status(401).json({
    jsonrpc: "2.0",
    error: { code: -32001, message: "Missing or invalid Authorization: Bearer token" },
    id: null,
  });
}

// Successful token checks are cached briefly: the server is stateless, so one
// client session (initialize, tools/list, tools/call, ...) would otherwise cost
// a `me` lookup per request. Only valid tokens are cached, keyed by a hash so
// raw tokens are not kept around. A revoked token works for at most the TTL.
// The entry also keeps what the token may use, which decides the tool list, so
// a changed permission shows within the TTL.
const TOKEN_CACHE_TTL_MS = 60_000;
const TOKEN_CACHE_MAX = 10_000;
interface ValidToken {
  userId: string;
  summary: AccessSummary | null;
}
const validTokens = new Map<string, ValidToken & { expiresAt: number }>(); // keyed by sha256(token)

/** Returns the token owner's user id and access summary, or null when the token is not valid. */
async function validateToken(client: AnnouncekitClient, token: string): Promise<ValidToken | null> {
  const key = createHash("sha256").update(token).digest("hex");
  const cached = validTokens.get(key);
  if (cached !== undefined && cached.expiresAt > Date.now()) return cached;
  validTokens.delete(key);

  const { userId, summary } = await fetchAccess(client);
  if (userId === null) return null;

  // Map keeps insertion order, so the first key is the oldest entry.
  if (validTokens.size >= TOKEN_CACHE_MAX) validTokens.delete(validTokens.keys().next().value!);
  validTokens.set(key, { expiresAt: Date.now() + TOKEN_CACHE_TTL_MS, userId, summary });
  return { userId, summary };
}

/** What the /mcp route hands the server factory for one request (in `authInfo.extra`). */
interface RequestScope {
  ctx: ToolContext;
  summary: AccessSummary | null;
  hidden: HiddenCall | null;
}

// The handler answers a failed request with a 500 itself and reports the error
// only here. It also reports its answers to bad requests (wrong version,
// headers or content type, missing client capability): those are expected and
// not logged.
function logRequestFailure(err: Error): void {
  if (
    err instanceof UnsupportedProtocolVersionError ||
    err instanceof MissingRequiredClientCapabilityError ||
    err.message.startsWith("Rejected inbound request") ||
    err.message.startsWith("Unsupported Media Type")
  ) {
    return;
  }
  log("error", "mcp request failed", { error: err.message });
}

// Serves 2026-07-28 requests and, statelessly, 2025-era ones. The factory runs
// for every request and builds a fresh server for the token checked in front
// of it: a server is never shared between requests.
const mcpHandler = toNodeHandler(
  createMcpHandler(
    ({ era, authInfo }) => {
      const scope = authInfo?.extra?.scope as RequestScope;
      return buildServer(scope.ctx, scope.summary, era, scope.hidden);
    },
    { onerror: logRequestFailure }
  ),
  { onerror: logRequestFailure }
);

app.post("/mcp", async (req, res) => {
  const token = bearer(req);
  if (!token) {
    unauthorized(req, res);
    return;
  }

  // Per-request: this customer's token -> their own client + server instance.
  const client = new AnnouncekitClient({
    graphqlUrl: config.graphqlUrl,
    auth: new TokenAuthProvider(token),
    clientLabel: "announcekit-mcp-http",
  });
  // Validate before dispatch: tool errors are returned inside HTTP 200 and
  // cannot trigger the client's OAuth recovery flow.
  let access: ValidToken;
  try {
    const valid = await validateToken(client, token);
    if (valid === null) {
      unauthorized(req, res);
      return;
    }
    access = valid;
  } catch (err) {
    if (err instanceof AuthError) {
      unauthorized(req, res);
    } else if (err instanceof RateLimitError) {
      log("warn", "token validation rate limited", { retry_after: err.retryAfterSeconds });
      if (err.retryAfterSeconds !== undefined) res.set("Retry-After", String(err.retryAfterSeconds));
      rpcError(res, 429, -32000, err.message);
    } else {
      log("error", "token validation failed", { error: err instanceof Error ? err.message : String(err) });
      rpcError(res, 500, -32603, "Failed to validate access token");
    }
    return;
  }
  // Everything from here runs inside the try: under Express 4 an error thrown
  // in this async route would end the process instead of this one request.
  try {
    const scope: RequestScope = {
      ctx: {
        client,
        log: {
          user_id: access.userId,
          client: (req.get("user-agent") ?? "").slice(0, 80) || undefined,
          protocol: (req.get("mcp-protocol-version") ?? "").slice(0, 32) || undefined,
        },
      },
      summary: access.summary,
      hidden: hiddenCall(req.body, access.summary),
    };
    const auth: AuthInfo = { token, clientId: "", scopes: [], extra: { scope } };
    await mcpHandler(Object.assign(req, { auth }), res, req.body);
  } catch (err) {
    log("error", "mcp request failed", { error: err instanceof Error ? err.message : String(err) });
    if (!res.headersSent) rpcError(res, 500, -32603, "Internal error");
    else res.end();
  }
});

// Stateless server: GET/DELETE (SSE stream / session end) are not supported.
const methodNotAllowed = (_req: express.Request, res: express.Response) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Method not allowed (stateless server)." },
    id: null,
  });
};
app.get("/mcp", methodNotAllowed);
app.delete("/mcp", methodNotAllowed);

// Body parser and other unhandled errors: answer with a JSON-RPC error instead
// of Express's default HTML page, and log one line without a stack trace.
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const type = (err as { type?: unknown } | null)?.type;
  const error = err instanceof Error ? err.message : String(err);
  if (type === "entity.parse.failed") {
    // No error message here: JSON.parse quotes part of the body in it.
    log("warn", "request body is not valid JSON", { status: 400 });
    rpcError(res, 400, -32700, "Parse error");
  } else if (type === "entity.too.large") {
    log("warn", "request body too large", { status: 413, error });
    rpcError(res, 413, -32600, "Request body too large");
  } else {
    log("error", "request failed", { status: 500, error });
    if (!res.headersSent) rpcError(res, 500, -32603, "Internal error");
    else res.end();
  }
});

app.listen(PORT, () => {
  console.error(`[announcekit-mcp] ready (http) on :${PORT}. ${TOOL_COUNT} tools. API: ${config.graphqlUrl}`);
});
