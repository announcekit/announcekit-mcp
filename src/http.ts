#!/usr/bin/env node
/**
 * http.ts — HOSTED entry point (multi-tenant, Streamable HTTP transport).
 *
 * Runs as a long-lived service (e.g. mcp.announcekit.com). Unlike stdio, MANY
 * customers hit the same process, each authenticating with their OWN token via
 * the Authorization header. So auth + client are built PER REQUEST, and we run
 * statelessly: a fresh MCP server + transport per request.
 */

import { createHash } from "node:crypto";
import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import { loadConfig } from "./config.js";
import { AuthError, RateLimitError } from "./core/errors.js";
import { TokenAuthProvider } from "./client/auth.js";
import { AnnouncekitClient } from "./client/announcekitClient.js";
import { buildServer, TOOL_COUNT } from "./server.js";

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

// ChatGPT plugin directory domain verification: OpenAI fetches this path and
// expects the exact challenge token from the developer portal as plain text.
// Set OPENAI_APPS_CHALLENGE_TOKEN in the deployment; unset means 404.
app.get("/.well-known/openai-apps-challenge", (_req, res) => {
  const token = process.env.OPENAI_APPS_CHALLENGE_TOKEN;
  if (!token) {
    res.status(404).type("text/plain").send("Not found");
    return;
  }
  res.type("text/plain").send(token);
});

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
const TOKEN_CACHE_TTL_MS = 60_000;
const TOKEN_CACHE_MAX = 10_000;
const validTokens = new Map<string, number>(); // sha256(token) -> expiresAt

async function isValidToken(client: AnnouncekitClient, token: string): Promise<boolean> {
  const key = createHash("sha256").update(token).digest("hex");
  const expiresAt = validTokens.get(key);
  if (expiresAt !== undefined && expiresAt > Date.now()) return true;
  validTokens.delete(key);

  const data = await client.graphql<{ me: { id: string } | null }>("query { me { id } }");
  if (!data.me) return false;

  // Map keeps insertion order, so the first key is the oldest entry.
  if (validTokens.size >= TOKEN_CACHE_MAX) validTokens.delete(validTokens.keys().next().value!);
  validTokens.set(key, Date.now() + TOKEN_CACHE_TTL_MS);
  return true;
}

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
  try {
    if (!(await isValidToken(client, token))) {
      unauthorized(req, res);
      return;
    }
  } catch (err) {
    if (err instanceof AuthError) {
      unauthorized(req, res);
    } else if (err instanceof RateLimitError) {
      console.error(JSON.stringify({
        ts: new Date().toISOString(), level: "warn", msg: "token validation rate limited",
        retry_after: err.retryAfterSeconds,
      }));
      if (err.retryAfterSeconds !== undefined) res.set("Retry-After", String(err.retryAfterSeconds));
      res.status(429).json({
        jsonrpc: "2.0",
        error: { code: -32000, message: err.message },
        id: null,
      });
    } else {
      console.error(JSON.stringify({
        ts: new Date().toISOString(), level: "error", msg: "token validation failed",
        error: err instanceof Error ? err.message : String(err),
      }));
      res.status(500).json({
        jsonrpc: "2.0",
        error: { code: -32603, message: "Failed to validate access token" },
        id: null,
      });
    }
    return;
  }
  const server = buildServer({ client });
  // Stateless mode: no session id, one server+transport per request.
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });

  res.on("close", () => {
    transport.close();
    server.close();
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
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

app.listen(PORT, () => {
  console.error(`[announcekit-mcp] ready (http) on :${PORT}. ${TOOL_COUNT} tools. API: ${config.graphqlUrl}`);
});
