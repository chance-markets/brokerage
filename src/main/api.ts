/**
 * Where the window's calls to Brokerage's routes go: to the account when this computer is signed in, to the team kept
 * on the computer when it isn't. The connectors are this computer's either way: their routes, and which an agent may
 * use, are answered here.
 */
import { publicMarketRead } from "@shared/harness/markets";
import type { AgentView, TeamView } from "@shared/views";
import { catalogNames, connectorRoute } from "./connector-routes";
import * as connectors from "./connectors";
import { localRequest, type LocalInit } from "./local/api";
import { ApiFail, request } from "./server";
import { windowMay } from "./window-routes";
import { secrets } from "./store";

/** An agent as the screens see it here: the account's connectors it uses, and this computer's. */
const withHere = (a: AgentView): AgentView => ({ ...a, connectors: [...new Set([...(a.connectors ?? []), ...connectors.forAgent(a.id)])] });

/** Whether this connector id is one of this computer's (else it's the account's). */
const isHere = (id: string) => connectors.list().some((c) => c.id === id);

/**
 * Connectors, signed in: `?on=account` (the Connectors place's account part) goes to the account as it is. Without
 * it, the agent screens see one list (the account's, then this computer's), and a change goes wherever that connector
 * is kept. A service from the catalog is added to the account, signed in to in the person's browser.
 */
async function connectorsSignedIn<T>(path: string, method: string, body: Record<string, unknown>, init: LocalInit): Promise<T | undefined> {
  const url = new URL(path, "http://here");
  const m = url.pathname.replace(/\/+$/, "").match(/^\/api\/harness\/connectors(?:\/([^/]+))?$/);
  if (!m) return undefined;
  if (url.searchParams.get("on") === "account") return request<T>(path, init);
  const id = m[1] ? decodeURIComponent(m[1]) : null;
  if (id) return isHere(id) ? undefined : request<T>(path, init);
  if (method === "POST" && "catalog" in body) return request<T>(path, init);
  if (method !== "GET") return undefined;
  const mine = (await connectorRoute(path, method, body)) as { connectors: unknown[] };
  const acc = await request<{ connectors: Record<string, unknown>[]; catalog?: { id: string }[] }>(path).catch(() => null);
  // The services there are to add: this computer's first (Coinbase connects only here), then the account's others.
  const here = catalogNames();
  const catalog = [...here, ...(acc?.catalog ?? []).filter((e) => !here.some((h) => h.id === e.id))];
  return { connectors: [...(acc?.connectors ?? []).map((c) => ({ ...c, where: "account" })), ...mine.connectors], catalog, more: "/connectors" } as T;
}

export async function route<T>(path: string, init: LocalInit = {}): Promise<T> {
  if (!windowMay(path)) throw new ApiFail("That isn't a route the app can call.", 403);
  const method = (init.method ?? (init.body !== undefined ? "POST" : "GET")).toUpperCase();
  const body = (init.body && typeof init.body === "object" ? init.body : {}) as Record<string, unknown>;
  const token = secrets.token();
  if (!token && publicMarketRead(path, method, init.body)) return request<T>(path, { method: "GET", auth: false });
  if (token) {
    const theirs = await connectorsSignedIn<T>(path, method, body, init);
    if (theirs !== undefined) return theirs;
  }
  const own = await connectorRoute(path, method, body);
  if (own !== undefined) return own as T;
  if (secrets.token() !== token) throw new ApiFail("The connected account changed.", 409);
  if (!token) return localRequest<T>(path, init);

  const p = path.split("?")[0].replace(/\/+$/, "");
  const agent = p.match(/^\/api\/harness\/agents\/[^/]+$/);
  if (agent && method === "PATCH" && "connectors" in body) {
    // This computer's connectors it may use stay here; the account's, and anything else in the change, go there.
    const { connectors: ids, ...rest } = body;
    const all = (Array.isArray(ids) ? ids : []).filter((x): x is string => typeof x === "string");
    const r = await request<{ agent: AgentView }>(path, { ...init, body: { ...rest, connectors: all.filter((x) => !isHere(x)).slice(0, 10) } });
    connectors.setForAgent(r.agent.id, all.filter(isHere).slice(0, 10));
    return { ...r, agent: withHere(r.agent) } as T;
  }
  const out = await request<T>(path, init);
  if (p === "/api/harness/agents" && method === "GET") {
    const team = out as TeamView;
    return { ...team, agents: team.agents.map(withHere) } as T;
  }
  if (agent && (method === "GET" || method === "PATCH")) {
    const r = out as { agent?: AgentView };
    return (r.agent ? { ...r, agent: withHere(r.agent) } : r) as T;
  }
  return out;
}
