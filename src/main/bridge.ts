/**
 * Brokerage's tools, served to the person's AI on this computer for one turn: an MCP endpoint on the loopback address
 * with a token of its own, closed when the turn ends. Every call goes to `onCall`, which takes it to Brokerage (that
 * decides and runs it) or to the person (a question, or a yes the server asked for).
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { ToolSpec } from "@shared/contract";

export interface Bridge { url: string; token: string; close(): void }

/** A call's answer: words, and a picture when there is one (the browser's look at a page). */
export interface CallOut { text: string; isError?: boolean; image?: { data: string; mimeType: string } }

export type CallHandler = (name: string, args: Record<string, unknown>) => Promise<CallOut>;

const MAX_BODY = 1_000_000;

/** The agent's own question to the owner, answered in the chat (Brokerage's ask_user, the answer as its result). */
export const ASK_USER: ToolSpec = {
  name: "ask_user",
  title: "A question",
  description: "Put one question to the owner with up to three short answers to pick from (they can also write their own). Use it to offer next steps or settle a choice. Their answer comes back as this tool's result. Never use it for a yes to a money move: those ask the owner by themselves, on a card of their own, so an answer is never Allow or Deny.",
  input_schema: {
    type: "object",
    properties: {
      question: { type: "string", description: "One or two short sentences." },
      options: {
        type: "array", maxItems: 3,
        items: { type: "object", properties: { label: { type: "string", description: "The answer, as the owner would say it." }, detail: { type: "string", description: "One line on what it means." } }, required: ["label"] },
      },
    },
    required: ["question", "options"],
  },
};

/** A routine's quiet ending (Brokerage's no_update): nothing goes into the chat. */
export const NO_UPDATE: ToolSpec = {
  name: "no_update",
  title: "Nothing new",
  description: "End this routine run without a message: nothing changed that the owner needs to hear about.",
  input_schema: { type: "object", properties: {} },
};

/** A question's answers never wear an approval card's buttons: a yes to a call is only ever its own card. */
const LIKE_A_YES = /^(allow|deny|hold to (send|allow|pay))[.!]?$/i;

/** The options an agent gave its question, in the shape the chat shows (labels as plain strings are taken too). */
export function optionsOf(v: unknown): { label: string; detail?: string }[] {
  return (Array.isArray(v) ? v : []).slice(0, 3).map((o) => {
    if (typeof o === "string") return { label: o.trim().slice(0, 120) };
    const x = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
    const detail = typeof x.detail === "string" ? x.detail.trim().slice(0, 200) : "";
    return { label: String(x.label ?? "").trim().slice(0, 120), ...(detail ? { detail } : {}) };
  }).filter((o) => o.label && !LIKE_A_YES.test(o.label));
}

const schemaOf = (t: ToolSpec) => {
  const s = (t.input_schema && typeof t.input_schema === "object" ? t.input_schema : {}) as Record<string, unknown>;
  return { ...s, type: "object" } as { type: "object"; [k: string]: unknown };
};

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error("too large")); req.destroy(); return; }
      parts.push(c);
    });
    req.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(parts).toString("utf8") || "null")); } catch (e) { reject(e); }
    });
    req.on("error", reject);
  });
}

export async function startBridge(tools: ToolSpec[], onCall: CallHandler): Promise<Bridge> {
  const token = randomBytes(32).toString("base64url");
  const expected = Buffer.from(`Bearer ${token}`);
  const list = tools.map((t) => ({ name: t.name, description: t.description, inputSchema: schemaOf(t), ...(t.title ? { title: t.title } : {}) }));

  const http = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const auth = Buffer.from(String(req.headers.authorization ?? ""));
      if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
        res.writeHead(401).end();
        return;
      }
      if (req.method !== "POST") {
        res.writeHead(405, { allow: "POST" }).end();
        return;
      }
      const body = await readBody(req);
      // Stateless: a server and transport for each request, as the SDK does it without sessions.
      const server = new Server({ name: "brokerage", version: "1.0.0" }, { capabilities: { tools: {} } });
      server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: list }));
      server.setRequestHandler(CallToolRequestSchema, async (r) => {
        const name = r.params.name;
        if (!list.some((t) => t.name === name)) return { content: [{ type: "text", text: `There's no tool called ${name}.` }], isError: true };
        const out = await onCall(name, (r.params.arguments ?? {}) as Record<string, unknown>);
        const picture = out.image ? [{ type: "image" as const, data: out.image.data, mimeType: out.image.mimeType }] : [];
        return { content: [{ type: "text" as const, text: out.text }, ...picture], ...(out.isError ? { isError: true } : {}) };
      });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => { void transport.close(); void server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "The bridge to Brokerage failed." } }));
    });
  });
  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(0, "127.0.0.1", () => { http.off("error", reject); resolve(); });
  });
  const { port } = http.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    token,
    close: () => { http.closeAllConnections?.(); http.close(); },
  };
}
