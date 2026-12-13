/**
 * One trading session per signed-in X: holds this device's approved agent client in memory, re-approves only when HL
 * says the agent is gone, and turns every order into an outcome in plain words. An order whose answer is lost is
 * looked up by its cloid once it can no longer land; it is never sent again automatically.
 */
import type { ExchangeClient } from "@nktkas/hyperliquid";
import type { PrivateKeyAccount } from "viem/accounts";
import { agentState, approve, type ApproveAgent } from "./agent";
import { marginModeOf, orderPreview, type PreviewAccount, type PreviewOptions } from "./preview";
import {
  agentClient, avgFillPx, cancelOrder, cancelTwap, closeWire, errorText, infoClient, isUnknownOutcome, orderPlan, place, placeTwap,
  plainError, plainOrderError, positionTpslWires, refused, setLeverage, settle, skipNoncesPast, type AgentActions, type Builder,
  type Grouping, type Outcome, type OrderWire, type TwapWire,
} from "./trade";
import type { Address, CancelOutcome, OrderOutcome, OrderRequest, PerpMarket, PerpOrder, PerpPosition, TpslOutcome } from "./types";

/** Both are HL refusing before it executes anything, so one retry can't double an order. */
const AGENT_GONE = /User or API Wallet (0x[0-9a-fA-F]{40}) does not exist/;
const BAD_NONCE = /Invalid nonce/;

export interface SessionOptions {
  /** Fires around every approval, including a silent re-approval in the middle of an order. */
  onApproving?: (busy: boolean) => void;
  /** The key approve() just returned, so the first action skips the extraAgents check. */
  agent?: PrivateKeyAccount;
  /**
   * Chance's builder code, and how to approve it for an account whose trading was turned on before it existed. Orders
   * carry it once the account has approved it; until then (or if HL ever refuses it) they go without.
   */
  builder?: { code: Builder; approve: () => Promise<void>; onChange?: (on: boolean) => void } | null;
}

/** Which way a TP/SL order on a position points: HL names them "Take Profit …" and "Stop …". */
const isTp = (o: PerpOrder) => /take profit/i.test(o.orderType);
const BUILDER_REFUSED = /builder/i;
const BUILDER_MIN_USD = 100;

/**
 * Create once X has money on HyperCore and this device has an approved key (agent.agentState / approve): before the
 * first deposit HL refuses approval, and each try would cost a signature and a new key.
 */
export class TradingSession {
  private ex: ExchangeClient | null = null;
  private agent: string | null = null;
  private starting: Promise<ExchangeClient> | null = null;
  private approving: Promise<ExchangeClient> | null = null;
  private readonly onApproving?: (busy: boolean) => void;
  private readonly builder: SessionOptions["builder"];
  private builderOn = false;
  private builderCheck: Promise<void> | null = null;

  /** `approveOnServer` asks the server to sign the agent approval as X; pass a stable wrapper. */
  constructor(readonly x: Address, private readonly approveOnServer: ApproveAgent, opts: SessionOptions = {}) {
    this.onApproving = opts.onApproving;
    this.builder = opts.builder ?? null;
    if (opts.agent) this.use(opts.agent);
  }

  private setBuilderOn(on: boolean) {
    if (this.builderOn === on) return;
    this.builderOn = on;
    this.builder?.onChange?.(on);
  }

  /**
   * Orders carry the builder code once X has approved it. "Turn on trading" approves it with the key; an account turned
   * on before the code existed gets the same approval once, here. Trading never waits on it or stops for it.
   */
  ensureBuilder(): Promise<void> {
    const b = this.builder;
    if (!b || this.builderOn) return Promise.resolve();
    this.builderCheck ??= (async () => {
      const approved = async () => (await infoClient.maxBuilderFee({ user: this.x.toLowerCase() as Address, builder: b.code.b })) >= b.code.f;
      // HL only takes a builder holding $100 in its perps account: until then orders simply go without the code.
      const live = async () => Number((await infoClient.clearinghouseState({ user: b.code.b })).marginSummary.accountValue) >= BUILDER_MIN_USD;
      try {
        if (!(await live())) return;
        if (!(await approved())) { await b.approve(); if (!(await approved())) return; }
        this.setBuilderOn(true);
      } catch { /* the next load tries again */ }
    })().finally(() => { this.builderCheck = null; });
    return this.builderCheck;
  }

  get ready(): boolean { return this.ex !== null; }

  /** Once per load (extraAgents, weight 20): is this device's key X's live agent? */
  async check(): Promise<"ready" | "needs-approval"> {
    const s = await agentState(this.x);
    if (s.state === "ready") { this.use(s.account); void this.ensureBuilder(); }
    return s.state;
  }

  /** "Turn on trading": the account approves a fresh key on the server. Throws plain words ("Add money to your trading account first."). */
  async enable(): Promise<void> { await this.approve(); void this.ensureBuilder(); }

  private use(account: PrivateKeyAccount): ExchangeClient {
    this.agent = account.address.toLowerCase();
    this.ex = agentClient(account);
    return this.ex;
  }

  /** Overridable for tests: approve a new key as X. */
  protected approveAgent(): Promise<PrivateKeyAccount> { return approve(this.x, this.approveOnServer); }

  private approve(): Promise<ExchangeClient> {
    this.approving ??= (async () => {
      this.onApproving?.(true);
      try { return this.use(await this.approveAgent()); } finally { this.onApproving?.(false); }
    })().finally(() => { this.approving = null; });
    return this.approving;
  }

  /** The client, checking HL once (extraAgents) on first use; approves only if this device's key isn't live. */
  private client(): Promise<ExchangeClient> {
    if (this.ex) return Promise.resolve(this.ex);
    this.starting ??= (async () => {
      const s = await agentState(this.x);
      return s.state === "ready" ? this.use(s.account) : this.approve();
    })().finally(() => { this.starting = null; });
    return this.starting;
  }

  /**
   * Run agent actions. When HL says our agent doesn't exist (expired, replaced on another device, or pruned after the
   * account emptied) approve a new one silently and retry once; on a stale nonce, skip ahead and retry once.
   */
  async run<T>(fn: (ex: AgentActions) => Promise<T>): Promise<T> {
    const ex = await this.client(), agent = this.agent;
    try {
      return await fn(ex);
    } catch (e) {
      const msg = errorText(e);
      const gone = msg.match(AGENT_GONE);
      if (gone) {
        // HL names the address it recovered. If that isn't our agent, the signing is broken: approving again won't fix it.
        if (gone[1].toLowerCase() !== agent) throw refused("This device couldn't sign for your trading account. Nothing was placed.");
        return fn(await this.approve());
      }
      if (BAD_NONCE.test(msg) && !isUnknownOutcome(e)) { skipNoncesPast(msg); return fn(ex); }
      throw e;
    }
  }

  /**
   * Place an order: re-price it now (the same preview the ticket shows, so a problem there stops it here), set the
   * leverage first if it differs and wait for it, then send. `current` is the coin's leverage as HL has it
   * (activeAssetData or the position); without it leverage is always set, which is harmless.
   */
  async placeOrder(
    market: PerpMarket,
    account: PreviewAccount | null,
    req: OrderRequest,
    opts: PreviewOptions & { current?: { type: "cross" | "isolated"; value: number }; onLeverage?: (leverage: number) => void } = {},
  ): Promise<OrderOutcome> {
    const p = orderPreview(market, account, req, opts);
    if (p.problem) return { kind: "error", message: p.problem };
    let plan: ReturnType<typeof orderPlan>;
    try {
      plan = orderPlan(market, req, p);
    } catch (e) {
      return { kind: "error", message: errorText(e) };
    }

    if (!req.reduceOnly) {
      const lev = Math.trunc(req.leverage);
      // The mode picked, except that an open trade keeps its own: Hyperliquid won't switch one that's open.
      const open = account?.positions.find((x) => x.coin === market.coin)?.leverage.type;
      const isCross = marginModeOf(market, open, req.margin, opts.current?.type ?? opts.leverageType) === "cross";
      const cur = opts.current;
      if (!cur || cur.value !== lev || (cur.type === "cross") !== isCross) {
        try {
          await this.run((ex) => setLeverage(ex, market.asset, lev, isCross));
        } catch (e) {
          if (isUnknownOutcome(e)) return { kind: "error", message: "Couldn't reach Hyperliquid. Nothing was placed." };
          return { kind: "error", message: `Couldn't set ${lev}x. ${plainError(e)}` };
        }
      }
      opts.onLeverage?.(lev);
    }
    if (plan.kind === "twap") return this.sendTwap(plan.twap);
    const outs = await this.send(plan.wires, plan.grouping);
    return "error" in outs ? { kind: "error", message: outs.error } : summarize(outs, plan.wires, plan.grouping, req.type);
  }

  /**
   * Close `fraction` of a position (all by default): at market off `market.markPx`, or resting at `limitPx`.
   * Reduce-only, so it can never open anything.
   */
  async closePosition(market: PerpMarket, position: PerpPosition, how: { fraction?: number; limitPx?: string } = {}): Promise<OrderOutcome> {
    const mark = market.markPx ?? market.midPx;
    if (!how.limitPx && !mark) return { kind: "error", message: "Waiting for a price. Try again in a moment." };
    let wire: OrderWire;
    try {
      wire = closeWire(market, position.szi, how.fraction ?? 1, how.limitPx ? { limitPx: how.limitPx } : { markPx: mark! });
    } catch (e) {
      return { kind: "error", message: errorText(e) };
    }
    const outs = await this.send([wire], "na");
    return "error" in outs ? { kind: "error", message: outs.error } : summarize(outs, [wire], "na", how.limitPx ? "limit" : "market");
  }

  /**
   * A position's take profit and stop loss as asked (null clears one). New ones go in first, tied to the position so
   * they follow its size; the ones they replace are cancelled after, so the trade is never left without either.
   */
  async setPositionTpsl(market: PerpMarket, position: PerpPosition, want: { tp: string | null; sl: string | null }, orders: PerpOrder[]): Promise<TpslOutcome> {
    const closing = position.side === "long" ? "short" : "long";
    const mine = orders.filter((o) => o.coin === market.coin && o.isTrigger && o.reduceOnly && o.side === closing);
    const plan = (kind: "tp" | "sl") => {
      const asked = kind === "tp" ? want.tp : want.sl;
      const have = mine.filter((o) => isTp(o) === (kind === "tp"));
      const keep = asked != null && have.some((o) => o.triggerPx != null && Number(o.triggerPx) === Number(asked));
      return { add: asked != null && !keep ? asked : null, drop: have.filter((o) => !(keep && Number(o.triggerPx) === Number(asked))) };
    };
    const tp = plan("tp"), sl = plan("sl");
    let wires: OrderWire[] = [];
    try {
      wires = positionTpslWires(market, position.szi, tp.add, sl.add);
    } catch (e) {
      return { ok: false, message: errorText(e) };
    }
    const kinds = [...(tp.add ? ["take profit"] : []), ...(sl.add ? ["stop loss"] : [])];
    const missed: { kind: string; why: string }[] = [];
    if (wires.length) {
      const outs = await this.send(wires, "positionTpsl");
      if ("error" in outs) return { ok: false, message: outs.error };
      outs.forEach((o, i) => { if (o.kind === "error") missed.push({ kind: kinds[i], why: o.message === "never" ? "It didn't go in." : plainOrderError(o.message) }); });
      if (missed.length === wires.length) return { ok: false, message: missed[0].why };
    }
    // Cancel only what was cleared or replaced: an old one whose replacement didn't go in stays.
    const drop = [...(missed.some((m) => m.kind === "take profit") ? [] : tp.drop), ...(missed.some((m) => m.kind === "stop loss") ? [] : sl.drop)];
    const note = missed.length ? `The ${missed[0].kind} didn't go in. ${missed[0].why}` : undefined;
    if (!drop.length) return { ok: true, note };
    try {
      await this.run((ex) => ex.cancel({ cancels: drop.map((o) => ({ a: market.asset, o: o.oid })) }));
      return { ok: true, note };
    } catch {
      return { ok: true, note: note ?? "The old one is still there too. Cancel it in Orders." };
    }
  }

  /** Stop a running TWAP. What it already traded stays traded. Throws plain words. */
  async stopTwap(market: PerpMarket, twapId: number): Promise<void> {
    try {
      await this.run((ex) => cancelTwap(ex, market.asset, twapId));
    } catch (e) {
      throw new Error(isUnknownOutcome(e) ? "Couldn't reach Hyperliquid. Try again." : plainError(e));
    }
  }

  /**
   * Cancel a resting order. If it had already gone, ask HL once whether it filled first, so the screen never says
   * "cancelled" about an order that opened a trade. Throws plain words otherwise.
   */
  async cancelOrder(market: PerpMarket, oid: number): Promise<CancelOutcome> {
    let r: "canceled" | "gone";
    try {
      r = await this.run((ex) => cancelOrder(ex, market.asset, oid));
    } catch (e) {
      throw new Error(isUnknownOutcome(e) ? "Couldn't reach Hyperliquid. Try again." : plainError(e));
    }
    if (r === "canceled") return "canceled";
    try {
      const s = await infoClient.orderStatus({ user: this.x.toLowerCase() as Address, oid });
      if (s.status !== "order" || s.order.status === "open") return "unknown";
      return s.order.status === "filled" || s.order.status === "triggered" ? "filled" : "canceled";
    } catch {
      return "unknown";
    }
  }

  /**
   * Send orders, with the builder code once it's approved: one Outcome each, or the error that stopped them all. If HL
   * refuses because of the code, nothing was placed, so they go again once without it. A lost answer is settled by
   * cloid once the action can no longer land, never sent again.
   */
  private async send(wires: OrderWire[], grouping: Grouping): Promise<Outcome[] | { error: string }> {
    let sentAt = Date.now();
    const go = (ex: AgentActions) => { sentAt = Date.now(); return place(ex, wires, grouping, this.builderOn && this.builder ? this.builder.code : null); };
    try {
      try {
        return await this.run(go);
      } catch (e) {
        if (!this.builderOn || isUnknownOutcome(e) || !BUILDER_REFUSED.test(errorText(e))) throw e;
        this.setBuilderOn(false);
        return await this.run(go);
      }
    } catch (e) {
      if (!isUnknownOutcome(e)) return { error: plainError(e) };
      return this.settleLost(wires, sentAt);
    }
  }

  /** Start a TWAP. Without a cloid a lost answer can't be looked up, so it says to check Orders instead. */
  private async sendTwap(twap: TwapWire): Promise<OrderOutcome> {
    try {
      return { kind: "twap", twapId: await this.run((ex) => placeTwap(ex, twap)) };
    } catch (e) {
      if (!isUnknownOutcome(e)) return { kind: "error", message: plainError(e) };
      return { kind: "error", message: "We couldn't confirm this TWAP. Check your orders before trying again." };
    }
  }

  /** The answer got lost: ask HL about each order, once they can no longer land. */
  private async settleLost(wires: OrderWire[], sentAt: number): Promise<Outcome[] | { error: string }> {
    const outs: Outcome[] = [];
    try {
      for (const [i, w] of wires.entries()) {
        const s = await settle(this.x, w.c as `0x${string}`, i === 0 ? sentAt : undefined);
        if (s === "never") outs.push({ kind: "error", message: "never" });
        else if (s.status === "open" || s.status === "triggered") outs.push({ kind: "resting", oid: s.oid });
        else if (s.filled > 0) outs.push({ kind: "filled", oid: s.oid, totalSz: String(s.filled), avgPx: String(await avgFillPx(this.x, s.oid, sentAt)) });
        else outs.push({ kind: "error", message: "never" });
      }
    } catch {
      return { error: "We couldn't confirm this order. Check your trades before trying again." };
    }
    if (outs.every((o) => o.kind === "error")) return { error: "Couldn't reach Hyperliquid. Nothing was placed." };
    return outs;
  }
}

/**
 * Many outcomes as one, for the ticket. The first order is the one asked for; with a take profit and stop loss,
 * the rest are those (HL holds them until the entry fills). A scale ladder counts what went in.
 */
function summarize(outs: Outcome[], wires: OrderWire[], grouping: Grouping, type: OrderRequest["type"]): OrderOutcome {
  const words = (o: Outcome) => (o.kind === "error" ? (o.message === "never" ? "It didn't go in." : plainOrderError(o.message)) : "");
  if (type === "scale") {
    const placed = outs.filter((o) => o.kind !== "error").length;
    const bad = outs.find((o) => o.kind === "error");
    if (!placed) return { kind: "error", message: bad ? words(bad) : "Nothing was placed." };
    return { kind: "scaled", placed, of: wires.length, ...(bad ? { note: words(bad) } : {}) };
  }
  const [first, ...rest] = outs;
  if (!first || first.kind === "error") return { kind: "error", message: first ? words(first) : "Nothing was placed." };
  let note: string | undefined;
  if (grouping === "normalTpsl") {
    const kids = wires.slice(1);
    const missed = rest.map((o, i) => (o.kind === "error" ? kids[i] : null)).filter(Boolean) as OrderWire[];
    if (missed.length) {
      const which = missed.map((w) => ("trigger" in w.t && w.t.trigger.tpsl === "tp" ? "take profit" : "stop loss"));
      note = `The ${which.join(" and ")} didn't go in. Set ${missed.length > 1 ? "them" : "it"} from Open trades.`;
    }
  }
  const isTrigger = "trigger" in (wires[0]?.t ?? {});
  if (first.kind === "filled") return { kind: "filled", size: +first.totalSz, avgPx: +first.avgPx, oid: first.oid, note };
  if (isTrigger) return { kind: "waiting", note }; // a stop: in, waiting for its price
  if (first.kind === "resting") return { kind: "resting", oid: first.oid, note };
  // HL took it but hasn't said where it is yet.
  return { kind: "error", message: "Hyperliquid is still working on this. Check your orders in a moment." };
}
