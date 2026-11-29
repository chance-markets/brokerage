/**
 * The connectors on this computer, plugged into the rest of the app: the turn loop gets the tools of the ones an agent
 * may use, the agent screens' connector routes are answered from them (signed in or not: they belong to this computer,
 * never the account), and an agent's connectors follow it into the account when the computer signs in.
 */
import { connectorHooks } from "./agents";
import { carryHooks } from "./claim";
import * as connectors from "./connectors";
import { CATALOG } from "./connectors/catalog";
import { connectorsOf } from "./local/api";
import { ApiFail } from "./server";

/** The approval line for a connector's call: what it is, and the first few things that go in. */
function summaryOf(title: string, args: Record<string, unknown>): string {
  const words = Object.entries(args).slice(0, 3).map(([k, v]) => `${k.replace(/_/g, " ")}: ${(typeof v === "string" ? v : JSON.stringify(v) ?? "").slice(0, 60)}`).join(", ");
  return words ? `${title} (${words})` : title;
}

/** One of this computer's connectors, as the agent screens see it: marked as kept here. */
export const here = <T extends object>(c: T): T & { where: "computer" } => ({ ...c, where: "computer" as const });

/** Each tool's title by its name in a turn, as the last listing gave it. */
const titles = new Map<string, string>();

export function wireConnectors(): void {
  connectorHooks.toolsFor = async (agentId) => {
    const tools = await connectors.toolsFor(agentId);
    for (const t of tools) titles.set(t.fn, t.spec.title ?? t.fn);
    return tools.map((t) => ({ fn: t.fn, spec: t.spec }));
  };
  connectorHooks.names = (agentId) => {
    const on = new Set(connectors.forAgent(agentId));
    return connectors.list().filter((c) => on.has(c.id)).map((c) => ({ id: c.id, name: c.name, tools: c.tools.length }));
  };
  connectorHooks.decide = (fn) => connectors.decide(fn);
  connectorHooks.summary = (fn, args) => summaryOf(titles.get(fn) ?? fn, args);
  connectorHooks.call = (fn, args, signal) => connectors.call(fn, args, signal);
  connectorsOf.get = (agentId) => connectors.forAgent(agentId);
  connectorsOf.set = (agentId, ids) => connectors.setForAgent(agentId, ids);
  // Signing in: each agent's connectors here follow it to its id on the account.
  carryHooks.rekey = (map) => {
    for (const [from, to] of Object.entries(map)) {
      const ids = connectors.forAgent(from);
      if (!ids.length) continue;
      connectors.setForAgent(to, [...new Set([...connectors.forAgent(to), ...ids])]);
      connectors.setForAgent(from, []);
    }
  };
}

/** The services this computer connects with one press, as the agent screens name them. */
export const catalogNames = () => CATALOG.map(({ id, name, line }) => ({ id, name, line }));

/**
 * The agent screens' connector routes, answered from this computer: the list, adding one by its link (and a key),
 * trusting it or checking it again, removing it. Undefined for any other path.
 */
export async function connectorRoute(path: string, method: string, body: Record<string, unknown>): Promise<unknown> {
  const p = path.split("?")[0].replace(/\/+$/, "");
  if (p === "/api/harness/connectors") {
    // `more`: the place with the catalog and its sign-ins, for the agent screens to point to, named by its services.
    if (method === "GET") return { connectors: connectors.list().map(here), catalog: catalogNames(), more: "/connectors" };
    if (method === "POST") {
      const url = typeof body.url === "string" ? body.url.trim() : "";
      if (!url) throw new ApiFail("Paste the server's MCP link.", 400);
      let host = "";
      try { host = new URL(url).hostname; } catch { throw new ApiFail("That isn't a link.", 400); }
      const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : host;
      const value = typeof body.value === "string" && body.value.trim() ? body.value.trim() : "";
      const header = typeof body.header === "string" && body.header.trim() ? body.header.trim() : "Authorization";
      return { connector: await connectors.add({ name, url, ...(value ? { header, value } : {}) }) };
    }
  }
  const one = p.match(/^\/api\/harness\/connectors\/([^/]+)$/);
  if (one) {
    const id = decodeURIComponent(one[1]);
    if (method === "PATCH") {
      if (body.trust === "ask" || body.trust === "auto") return { connector: connectors.setTrust(id, body.trust) };
      if (body.check === true) return { connector: await connectors.check(id) };
      // This computer signs in itself: the browser opens and the sign-in comes back here, so there's no page to send.
      if (body.signIn === true) return { connector: await connectors.signIn(id), signIn: null };
      throw new ApiFail("Trust it, check it again, or sign in.", 400);
    }
    if (method === "DELETE") {
      await connectors.remove(id);
      return { ok: true };
    }
  }
  return undefined;
}
