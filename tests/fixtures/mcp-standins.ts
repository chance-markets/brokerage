/**
 * Stand-in MCP servers on 127.0.0.1 for the connector tests: one behind its own OAuth (discovery, dynamic client
 * registration, an authorize step that approves at once, PKCE-checked tokens and refresh), one behind a header key,
 * and one on the older HTTP+SSE transport. Nothing here reaches any real service.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from "@modelcontextprotocol/sdk/types.js";

export interface StandInTool { def: Tool; run(args: Record<string, unknown>): CallToolResult }

export const TOOLS: StandInTool[] = [
  {
    def: { name: "get_price", title: "Get price", description: "The price of a coin.", inputSchema: { type: "object", properties: { symbol: { type: "string" } }, required: ["symbol"] }, annotations: { readOnlyHint: true } },
    run: (a) => ({ content: [{ type: "text", text: `${String(a.symbol)} 100000` }] }),
  },
  {
    def: { name: "place_order", description: "Places an order.", inputSchema: { type: "object", properties: { side: { type: "string" } } }, annotations: { readOnlyHint: false, destructiveHint: true } },
    run: (a) => ({ content: [{ type: "text", text: `Order placed: ${String(a.side ?? "buy")}` }] }),
  },
  {
    def: { name: "big_report", description: "A very long report.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
    run: () => ({ content: [{ type: "text", text: "x".repeat(50_000) }] }),
  },
];

function read(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => parts.push(c));
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", reject);
  });
}

function mcpServer(tools: StandInTool[]): Server {
  const server = new Server({ name: "stand-in", version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: tools.map((t) => t.def) }));
  server.setRequestHandler(CallToolRequestSchema, async (r) => {
    const t = tools.find((x) => x.def.name === r.params.name);
    if (!t) return { content: [{ type: "text", text: `No tool ${r.params.name}` }], isError: true };
    return t.run((r.params.arguments ?? {}) as Record<string, unknown>);
  });
  return server;
}

/** Streamable HTTP, stateless, answering in JSON: a fresh server for each request. */
async function serveMcp(req: IncomingMessage, res: ServerResponse, tools: StandInTool[]): Promise<void> {
  if (req.method !== "POST") {
    res.writeHead(405, { allow: "POST" }).end();
    return;
  }
  const raw = await read(req);
  const server = mcpServer(tools);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => { void transport.close(); void server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, raw ? JSON.parse(raw) : undefined);
}

async function listen(http: HttpServer): Promise<string> {
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
}

const stop = (http: HttpServer) => () => new Promise<void>((resolve) => { http.closeAllConnections?.(); http.close(() => resolve()); });

const rand = () => randomBytes(18).toString("base64url");

/** A loopback redirect matches its registration on any port (RFC 8252); everything else must be exact. */
function sameRedirect(registered: string, asked: string): boolean {
  if (registered === asked) return true;
  try {
    const a = new URL(asked), r = new URL(registered);
    return a.hostname === "127.0.0.1" && r.hostname === "127.0.0.1" && a.protocol === r.protocol && a.pathname === r.pathname && a.search === r.search;
  } catch {
    return false;
  }
}

export interface OAuthStandIn {
  url: string;
  seen: { registrations: number; authorizations: URLSearchParams[]; codeGrants: number; refreshes: number; mcpUnauthorized: number };
  /** Every token issued so far, to look for on disk. */
  issued: string[];
  /** Access tokens stop working; refresh tokens still do. */
  expire(): void;
  /** Every token stops working: only a new sign-in helps. */
  revoke(): void;
  close(): Promise<void>;
}

export async function oauthStandIn(tools: StandInTool[] = TOOLS): Promise<OAuthStandIn> {
  const clients = new Map<string, { redirect_uris: string[] }>();
  const codes = new Map<string, { clientId: string; challenge: string; redirectUri: string }>();
  const access = new Set<string>();
  const refresh = new Map<string, string>();
  const seen = { registrations: 0, authorizations: [] as URLSearchParams[], codeGrants: 0, refreshes: 0, mcpUnauthorized: 0 };
  const issued: string[] = [];
  let base = "";

  const issue = (clientId: string) => {
    const a = `at_${rand()}`, r = `rt_${rand()}`;
    access.add(a);
    refresh.set(r, clientId);
    issued.push(a, r);
    return { access_token: a, token_type: "Bearer", expires_in: 3600, refresh_token: r, scope: "prices" };
  };

  const http = createServer((req, res) => {
    void (async () => {
      const u = new URL(req.url ?? "/", base);
      const json = (status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (req.method === "GET" && u.pathname === "/.well-known/oauth-protected-resource/mcp") {
        return json(200, { resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ["prices"], bearer_methods_supported: ["header"] });
      }
      if (req.method === "GET" && u.pathname === "/.well-known/oauth-authorization-server") {
        return json(200, {
          issuer: base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
        });
      }
      if (req.method === "POST" && u.pathname === "/register") {
        const body = JSON.parse(await read(req)) as { redirect_uris?: string[] };
        if (!Array.isArray(body.redirect_uris) || !body.redirect_uris.length) return json(400, { error: "invalid_redirect_uri" });
        const id = `client_${rand()}`;
        clients.set(id, { redirect_uris: body.redirect_uris });
        seen.registrations++;
        issued.push(id);
        return json(201, { ...body, client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000) });
      }
      if (req.method === "GET" && u.pathname === "/authorize") {
        const p = u.searchParams;
        seen.authorizations.push(p);
        const clientId = p.get("client_id") ?? "";
        const c = clients.get(clientId);
        const redirect = p.get("redirect_uri") ?? "";
        if (!c || p.get("response_type") !== "code" || p.get("code_challenge_method") !== "S256" || !p.get("code_challenge")) return json(400, { error: "invalid_request" });
        if (!c.redirect_uris.some((r) => sameRedirect(r, redirect))) return json(400, { error: "invalid_request", error_description: "Unregistered redirect_uri" });
        // The person approves at once.
        const code = `code_${rand()}`;
        codes.set(code, { clientId, challenge: p.get("code_challenge")!, redirectUri: redirect });
        const back = new URL(redirect);
        back.searchParams.set("code", code);
        if (p.get("state")) back.searchParams.set("state", p.get("state")!);
        res.writeHead(302, { location: back.toString() }).end();
        return;
      }
      if (req.method === "POST" && u.pathname === "/token") {
        const p = new URLSearchParams(await read(req));
        if (p.get("grant_type") === "authorization_code") {
          const code = p.get("code") ?? "";
          const c = codes.get(code);
          codes.delete(code);
          if (!c || c.clientId !== p.get("client_id") || c.redirectUri !== p.get("redirect_uri")) return json(400, { error: "invalid_grant" });
          const verifier = p.get("code_verifier") ?? "";
          if (createHash("sha256").update(verifier).digest("base64url") !== c.challenge) return json(400, { error: "invalid_grant", error_description: "PKCE check failed" });
          seen.codeGrants++;
          return json(200, issue(c.clientId));
        }
        if (p.get("grant_type") === "refresh_token") {
          const rt = p.get("refresh_token") ?? "";
          const clientId = refresh.get(rt);
          if (!clientId) return json(400, { error: "invalid_grant" });
          refresh.delete(rt);
          seen.refreshes++;
          return json(200, issue(clientId));
        }
        return json(400, { error: "unsupported_grant_type" });
      }
      if (u.pathname === "/mcp") {
        const auth = String(req.headers.authorization ?? "");
        if (!auth.startsWith("Bearer ") || !access.has(auth.slice(7))) {
          seen.mcpUnauthorized++;
          res.writeHead(401, { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` }).end();
          return;
        }
        return serveMcp(req, res, tools);
      }
      res.writeHead(404).end();
    })().catch(() => { if (!res.headersSent) res.writeHead(500).end(); });
  });
  base = await listen(http);
  return {
    url: `${base}/mcp`,
    seen,
    issued,
    expire: () => access.clear(),
    revoke: () => { access.clear(); refresh.clear(); },
    close: stop(http),
  };
}

/** A server that wants one header with one key, and turns anything else away. */
export async function keyStandIn(header: string, key: string, tools: StandInTool[] = TOOLS): Promise<{ base: string; close(): Promise<void> }> {
  const http = createServer((req, res) => {
    if (String(req.headers[header.toLowerCase()] ?? "") !== key) {
      res.writeHead(401).end();
      return;
    }
    void serveMcp(req, res, tools).catch(() => { if (!res.headersSent) res.writeHead(500).end(); });
  });
  const base = await listen(http);
  return { base, close: stop(http) };
}

/** The older HTTP+SSE transport: a stream at /sse and messages posted to /messages. A POST to /sse is refused. */
export async function sseStandIn(tools: StandInTool[] = TOOLS): Promise<{ url: string; close(): Promise<void> }> {
  const sessions = new Map<string, SSEServerTransport>();
  const http = createServer((req, res) => {
    void (async () => {
      const u = new URL(req.url ?? "/", "http://127.0.0.1");
      if (u.pathname === "/sse" && req.method === "GET") {
        const transport = new SSEServerTransport("/messages", res);
        sessions.set(transport.sessionId, transport);
        res.on("close", () => sessions.delete(transport.sessionId));
        await mcpServer(tools).connect(transport);
        return;
      }
      if (u.pathname === "/messages" && req.method === "POST") {
        const t = sessions.get(u.searchParams.get("sessionId") ?? "");
        if (!t) return void res.writeHead(404).end();
        await t.handlePostMessage(req, res);
        return;
      }
      res.writeHead(u.pathname === "/sse" ? 405 : 404).end();
    })().catch(() => { if (!res.headersSent) res.writeHead(500).end(); });
  });
  const base = await listen(http);
  return { url: `${base}/sse`, close: stop(http) };
}
