/**
 * Development only: a walk through the app against the stand-in server, saving a picture of each screen
 * (BROKERAGE_TOUR=<folder>). It uses a throwaway data folder and never opens the real site. BROKERAGE_TOUR_AI picks
 * the AI (codex, grok or claude); BROKERAGE_TOUR_TURN=1 also has Chief answer two real messages on that AI (reading
 * the balance, then a move that waits for a yes), still against the stand-in server. The agents' browser opens
 * example.com and DuckDuckGo's plain search page; BROKERAGE_TOUR_ONLY=browser walks through just that part, and
 * BROKERAGE_TOUR_ONLY=notify through what's told outside the window (after signing in). Notifications are stood in
 * for, except one real, silent one with BROKERAGE_TOUR_REAL_NOTE=1, to see the system show it. BROKERAGE_TOUR_ONLY=yes
 * walks through the yeses the web and this computer hand each other (after signing in), with the AI stood in for.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { BrowserWindow, app, nativeTheme, shell } from "electron";
import { browserHooks, type BrowserTurn } from "./agents";
import { where } from "./browser/view";
import { mockHooks, mockWebNewAgent, mockWebPending, mockWebSay, mockWebWrite } from "./mock";
import * as notify from "./notify";
import { PROVIDERS } from "./providers";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Step = (name: string, ok: boolean | Promise<boolean>) => Promise<void>;

async function shot(win: BrowserWindow, dir: string, name: string): Promise<void> {
  // A window in the background keeps its last frame: ask for a fresh one first, or the picture is a step behind.
  win.webContents.invalidate();
  await wait(250);
  await win.webContents.capturePage(undefined, { stayHidden: true });
  await wait(350);
  const img = await win.webContents.capturePage(undefined, { stayHidden: true });
  writeFileSync(join(dir, `${name}.png`), img.toPNG());
}

/** Click the first element matching `selector` whose text includes `text`. */
async function click(win: BrowserWindow, selector: string, text: string): Promise<boolean> {
  return win.webContents.executeJavaScript(`(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.includes(${JSON.stringify(text)}) && !e.disabled);
    if (!el) return false;
    el.click();
    return true;
  })()`);
}

async function until(win: BrowserWindow, js: string, ms = 20_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await win.webContents.executeJavaScript(js).catch(() => false)) return true;
    await wait(300);
  }
  return false;
}

/** Type into the chat's box (as React sees typing) and send it. */
async function say(win: BrowserWindow, text: string): Promise<boolean> {
  const typed = await win.webContents.executeJavaScript(`(() => {
    const ta = document.querySelector("#chat-text");
    if (!ta) return false;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(ta, ${JSON.stringify(text)});
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  if (!typed) return false;
  await wait(300);
  return click(win, "button.chat-send", "");
}

const WORKING = `!!document.querySelector(".chat-send .spin")`;

/**
 * The agents' browser: the person opens it from the sidebar and closes it; then pages are driven through the same
 * tool layer an agent's turn uses (Scout's, here): example.com opened, read and pictured with the panel showing it,
 * the live page checked against its place, the browser's refusals, a search typed and sent (the yes it asks for given
 * here), and Stop.
 */
async function browserTour(win: BrowserWindow, dir: string, step: Step, log: string[]): Promise<void> {
  const who: BrowserTurn = { turn: `tour-${Date.now()}`, agentId: "tour-scout", name: "Scout", look: "scout", chain: [] };
  const use = async (name: string, args: Record<string, unknown> = {}) => {
    const prep = await browserHooks.prepare(name, args, who);
    return { prep, out: prep.refused ? null : await browserHooks.call(name, args, who) };
  };
  const words = (s: string | undefined) => (s ?? "none").replace(/\s+/g, " ").slice(0, 400);

  await step("browser: opens from the sidebar", click(win, ".place-web", "Browser"));
  await step("browser: panel shows, nothing open", until(win, `!!document.querySelector(".bw .bw-empty")`, 5_000));
  await wait(900);
  await shot(win, dir, "40-browser-empty");
  await step("browser: closes", click(win, ".bw-close", ""));
  await step("browser: closed cleanly", until(win, `!document.querySelector(".bw") && getComputedStyle(document.querySelector(".window")).gridTemplateColumns.split(" ").length === 2`, 3_000));

  const open = await use("browser_open", { url: "https://example.com" });
  log.push(`browser open: ${words(open.out?.text ?? open.prep.refused)}`);
  await step("browser: example.com opened", !!open.out && !open.out.isError);
  await step("browser: panel opens by itself", until(win, `document.querySelector(".bw-title")?.textContent === "Scout is browsing"`, 5_000));
  await step("browser: address shown", until(win, `!!document.querySelector(".bw-address")?.textContent.includes("example.com")`, 5_000));
  // Its page in the person's own browser (the tour's stands in, and says what it was asked to open).
  const outside: string[] = [];
  const systemBrowser = shell.openExternal;
  (shell as { openExternal: (url: string) => Promise<void> }).openExternal = async (url) => { outside.push(url); };
  await click(win, ".bw-out", "");
  await wait(400);
  (shell as { openExternal: typeof systemBrowser }).openExternal = systemBrowser;
  await step("browser: opens in your browser", outside[0] === "https://example.com/");
  const read = await use("browser_read");
  log.push(`browser read: ${words(read.out?.text ?? read.prep.refused)}`);
  await step("browser: read", !!read.out && /Example Domain/.test(read.out.text) && /\[1\] link/.test(read.out.text));
  const pic = await use("browser_screenshot");
  log.push(`browser picture: ${words(pic.out?.text ?? pic.prep.refused)}`);
  await step("browser: picture", !!pic.out?.image);
  if (pic.out?.image) writeFileSync(join(dir, "42-browser-picture.jpg"), Buffer.from(pic.out.image.data, "base64"));
  await step("browser: last picture under the live page", until(win, `!!document.querySelector(".bw-still")`, 5_000));
  await wait(1200);
  await shot(win, dir, "41-browser-example");
  // The live page sits exactly on the place the panel keeps for it.
  const box = JSON.parse(await win.webContents.executeJavaScript(`JSON.stringify(document.querySelector(".bw-page")?.getBoundingClientRect() ?? null)`)) as { x: number; y: number; width: number; height: number } | null;
  const at = where();
  log.push(`browser live page: ${JSON.stringify(at)} on its place ${JSON.stringify(box && { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) })}`);
  await step("browser: live page on its place", !!box && at.visible && Math.abs(at.bounds.x - box.x) <= 1 && Math.abs(at.bounds.y - box.y) <= 1 && Math.abs(at.bounds.width - box.width) <= 1 && Math.abs(at.bounds.height - box.height) <= 1);

  // What it won't do, and what asks first.
  const intoLink = await browserHooks.prepare("browser_type", { ref: 1, text: "hello" }, who);
  log.push(`browser type into a link: ${words(intoLink.refused)}`);
  await step("browser: won't type into a link", !!intoLink.refused);
  const local = await browserHooks.prepare("browser_open", { url: "localhost:3000" }, who);
  await step("browser: won't open this computer", !!local.refused);
  const link = await browserHooks.prepare("browser_click", { ref: 1 }, who);
  await step("browser: a link's click runs without asking", !link.ask && !link.refused);

  const search = await use("browser_open", { url: "https://html.duckduckgo.com/html/" });
  await step("browser: search page opened", !!search.out && !search.out.isError);
  const form = await use("browser_read");
  const box2 = form.out?.text.match(/\[(\d+)\] (?:search|text) box/);
  const button = form.out?.text.match(/\[(\d+)\] button[^\n]*\(sends the form\)/);
  if (button) {
    const send = await browserHooks.prepare("browser_click", { ref: Number(button[1]) }, who);
    log.push(`browser send ask: ${send.ask ? send.summary : "no ask"}`);
    await step("browser: sending a form asks first", send.ask && !send.refused);
  }
  const ask = box2 ? await browserHooks.prepare("browser_type", { ref: Number(box2[1]), text: "example domain", submit: true }, who) : null;
  log.push(`browser type ask: ${ask ? `${ask.ask ? "asks" : "doesn't ask"}: ${ask.summary} ${JSON.stringify(ask.input ?? [])}` : "no box found"}`);
  await step("browser: typing asks first", !!ask?.ask && !ask.refused);
  if (ask?.ask) {
    // The owner's yes, given here: it types and sends.
    const typed = await browserHooks.call("browser_type", { ref: Number(box2![1]), text: "example domain", submit: true }, who);
    log.push(`browser typed: ${words(typed.text)}`);
    await step("browser: typed and sent", !typed.isError);
  }
  await wait(1800);
  await shot(win, dir, "43-browser-search");
  // A yes holds only where it was asked: once the page is another, the typing it allowed doesn't happen.
  const results = await use("browser_read");
  const box3 = results.out?.text.match(/\[(\d+)\] (?:search|text) box/);
  const ask2 = box3 ? await browserHooks.prepare("browser_type", { ref: Number(box3[1]), text: "elsewhere" }, who) : null;
  await use("browser_open", { url: "https://example.com" });
  const moved = box3 ? await browserHooks.call("browser_type", { ref: Number(box3[1]), text: "elsewhere" }, who) : null;
  log.push(`browser yes on another page: ${words(moved?.text)}`);
  await step("browser: a yes holds only on its page", !!ask2?.ask && moved?.isError === true);
  await use("browser_back");

  // A dialog over the browser: the live page steps away under it (its last picture shows), and comes back after.
  await click(win, ".engine", "");
  await until(win, `!!document.querySelector(".engine-dialog")`, 5_000);
  await wait(900);
  await step("browser: steps away under a dialog", !where().visible);
  await shot(win, dir, "43b-browser-under-dialog");
  await win.webContents.executeJavaScript(`document.querySelector('.engine-dialog [aria-label="Close"]')?.click()`);
  await wait(1200);
  await step("browser: back after the dialog", where().visible);
  // The agent's settings beside it: they float over the chat, clear of the browser.
  await win.webContents.executeJavaScript(`document.querySelector(".chat-gear")?.click()`);
  await until(win, `!!document.querySelector(".set-panel")`, 5_000);
  await wait(900);
  await shot(win, dir, "43c-browser-with-settings");
  await step("browser: settings clear of it", win.webContents.executeJavaScript(`(() => { const a = document.querySelector(".set-panel")?.getBoundingClientRect(); const b = document.querySelector(".bw")?.getBoundingClientRect(); return !!a && !!b && a.right <= b.left; })()`));
  await step("browser: still showing beside the settings", where().visible);
  await win.webContents.executeJavaScript(`document.querySelector(".set-close")?.click()`);
  await wait(500);

  // Narrower windows: the panel keeps its place beside the island, and at the narrowest floats over it; the live
  // page follows it either way.
  const [w0, h0] = win.getSize();
  for (const [w, name] of [[1000, "43d-browser-narrow"], [900, "43e-browser-narrowest"]] as const) {
    win.setSize(w, 720);
    await wait(1500);
    await shot(win, dir, name);
    const r = JSON.parse(await win.webContents.executeJavaScript(`JSON.stringify(document.querySelector(".bw-page")?.getBoundingClientRect() ?? null)`)) as { x: number; y: number; width: number } | null;
    const v = where();
    await step(`browser: live page follows at ${w}px`, !!r && v.visible && Math.abs(v.bounds.x - r.x) <= 1 && Math.abs(v.bounds.y - r.y) <= 1 && Math.abs(v.bounds.width - r.width) <= 1);
  }
  win.setSize(w0, h0);
  await wait(1200);

  // A PDF shows in the browser's own viewer; its words can't be read there, so the agent is told to look instead.
  await use("browser_open", { url: "https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf" });
  const pdf = await use("browser_read");
  await step("browser: a PDF says to look at it", /A PDF/.test(pdf.out?.text ?? ""));
  const pdfPic = await use("browser_screenshot");
  if (pdfPic.out?.image) writeFileSync(join(dir, "46-browser-pdf.jpg"), Buffer.from(pdfPic.out.image.data, "base64"));
  await step("browser: a PDF pictured", !!pdfPic.out?.image);
  await use("browser_back");

  await step("browser: stop", click(win, ".bw button", "Stop"));
  await step("browser: closes when stopped", until(win, `!document.querySelector(".bw")`, 5_000));
  const after = await browserHooks.prepare("browser_read", {}, who);
  await step("browser: stays stopped for the turn", /stopped your browsing/.test(after.refused ?? ""));
  browserHooks.end(who.turn);
  await wait(700);
  await shot(win, dir, "44-browser-stopped");
}

/**
 * What waits on the owner, told outside the window, through the hooks a turn uses (signed in, on the stand-in's team):
 * a yes waiting in Trader's chat while the person is away rings and counts on the dock, its click opens that chat, a
 * yes for the chat in front of them only counts, answering takes a notification away, and a reply shows quietly only
 * while the app is in back, going once its chat is opened. The system's notifications are stood in for (the tour
 * never shows real ones); the count is the dock's own, and the taskbar's number is drawn as Windows would get it.
 */
async function notifyTour(win: BrowserWindow, dir: string, step: Step, log: string[]): Promise<void> {
  const shown: { words: notify.Words; sound: boolean; closed: boolean; click: () => void }[] = [];
  const show = notify.notifyHooks.show, front = notify.notifyHooks.front, open = notify.notifyHooks.open;
  // A click takes the window to the chat as it does for the person, without bringing the tour's window forward.
  notify.notifyHooks.open = (href) => win.webContents.send("navigate", href);
  notify.notifyHooks.show = (words, sound) => {
    const s = { words, sound, closed: false, click: () => {} };
    shown.push(s);
    return { close: () => { s.closed = true; }, on: (_e: "click", fn: () => void) => { s.click = fn; } };
  };
  // The tour's window sits behind whatever the person is doing: in front or away is set here.
  let inFront = false;
  notify.notifyHooks.front = () => inFront;
  const dock = () => (process.platform === "darwin" ? app.dock?.getBadge() ?? "" : String(app.getBadgeCount()));
  const trader: notify.ChatPlace = { agent: "a-trader", starter: "trader", thread: null };
  const scout: notify.ChatPlace = { agent: "a-scout", starter: "scout", thread: null };
  const yes = (id: string, who: string, line: string, place: notify.ChatPlace): notify.Wait => ({ id, turn: "tour-turn", kind: "yes", who, line, place });

  // Away, with Chief's chat open: Trader's yes rings and counts.
  notify.waiting(yes("tour-1", "Trader", "Move $25.00 from your balance to Predictions. It lands about $25.00.", trader));
  log.push(`notify yes: ${shown[0] ? `${shown[0].words.title} | ${shown[0].words.body} | sound ${shown[0].sound}` : "none"}`);
  await step("notify: a yes rings", shown.length === 1 && shown[0].words.title === "Trader needs your yes" && shown[0].sound);
  await step("notify: the dock counts it", dock() === "1");
  // Its click: Trader's chat, in front.
  shown[0]?.click();
  inFront = true;
  await step("notify: a click opens that chat", until(win, `location.pathname === "/agents/trader" && !!document.querySelector(".desk .chat-head")`, 8_000));
  await wait(1500);
  await shot(win, dir, "50-notify-opened");
  // In front of Trader's chat: another yes there only counts; one from Scout's chat rings.
  notify.waiting(yes("tour-2", "Trader", "Buy $10.00 of SOL.", trader));
  await step("notify: none for the chat in front", shown.length === 1);
  notify.waiting({ ...yes("tour-3", "Scout", "Which markets should the brief cover?", scout), kind: "question" });
  await step("notify: a question from another chat rings", shown.length === 2 && shown[1].words.title === "Scout asks");
  await step("notify: the dock counts all three", dock() === "3");
  // Answered: taken away, and the count goes with them.
  notify.answered("tour-3");
  await step("notify: answered, taken away", shown[1].closed);
  notify.turnEnded("tour-turn");
  await step("notify: the dock clears", dock() === "" || dock() === "0");
  // A reply: nothing while the app is in front, a quiet one while it's in back, gone once its chat is opened.
  notify.replied({ place: scout, who: "Scout", about: "Morning brief", text: "**BTC** is up 3% overnight. Your SOL long is 1.2% from its stop." });
  await step("notify: no reply note while in front", shown.length === 2);
  inFront = false;
  notify.replied({ place: scout, who: "Scout", about: "Morning brief", text: "**BTC** is up 3% overnight. Your SOL long is 1.2% from its stop." });
  log.push(`notify reply: ${shown[2] ? `${shown[2].words.title} | ${shown[2].words.subtitle} | ${shown[2].words.body} | sound ${shown[2].sound}` : "none"}`);
  await step("notify: a reply shows quietly while away", shown.length === 3 && !shown[2].sound && shown[2].words.body.startsWith("BTC is up 3%"));
  inFront = true;
  await click(win, ".rail-row", "Scout");
  await until(win, `location.pathname === "/agents/scout"`, 5_000);
  notify.seen();
  await step("notify: read once its chat opens", shown[2].closed);
  // The taskbar's number on Windows, drawn here as it would be there.
  for (const n of [3, 12]) {
    const img = await notify.countImage(win, n).catch(() => null);
    if (img) writeFileSync(join(dir, `51-taskbar-count-${n}.png`), img.toPNG());
    await step(`notify: taskbar count ${n} drawn`, !!img && !img.isEmpty() && img.getSize().width === 32);
  }
  notify.notifyHooks.show = show;
  notify.notifyHooks.front = front;
  notify.notifyHooks.open = open;
  if (process.env.BROKERAGE_TOUR_REAL_NOTE === "1") {
    // One real notification through the app's own path, plainly worded and silent: whether the system showed it. macOS
    // asked the person when the tour finished setting up (askOnce); it still waits a minute for an answer to come.
    const asked = Date.now();
    const real = show({ title: "Chance Brokerage", body: "Notifications work on this computer." }, false, "tour") as unknown as Electron.Notification | null;
    const said = !real ? "not supported here" : await new Promise<string>((resolve) => {
      real.once("show", () => resolve("shown"));
      real.once("failed", (_e, error) => resolve(`failed: ${error}`));
      setTimeout(() => resolve("no answer in a minute"), 60_000);
    });
    // How long the system took: at once means it never asked the person.
    log.push(`real notification: ${said} (after ${((Date.now() - asked) / 1000).toFixed(1)} s)`);
    await step("notify: the system shows them", said === "shown");
    setTimeout(() => real?.close(), 4_000);
  }
  await click(win, ".rail-row", "Chief");
  await until(win, `location.pathname === "/agents/chief"`, 5_000);
  await wait(800);
}

/** Every prompt the stood-in AI was given, to check what it was told. */
const prompts: string[] = [];

/**
 * The AI, stood in for (BROKERAGE_TOUR_ONLY=yes): asked to move $25 it does, through the same tools a real one gets,
 * and says how that went; told what came of a step that ran on the web, it says so; a new agent asks its hello
 * question and does what was picked; asked for the balance, it gives it; anything else gets a hello. No real AI runs.
 */
function standInAi(id: string): void {
  const p = PROVIDERS[id as keyof typeof PROVIDERS];
  if (!p) return;
  const say = (input: { onText(d: string): void }, reply: string) => { input.onText(reply); return { reply, error: null, session: null }; };
  /** One tool call through the turn's bridge, as the real AI makes it: what came back, in words. */
  const use = async (input: { mcp: { url: string; token: string } }, name: string, args: Record<string, unknown>) => {
    const client = new Client({ name: "tour", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(input.mcp.url), { requestInit: { headers: { Authorization: `Bearer ${input.mcp.token}` } } }));
    const r = (await client.callTool({ name, arguments: args }, undefined, { timeout: 5 * 60_000 })) as { content?: { text?: string }[] };
    await client.close();
    return r.content?.[0]?.text ?? "";
  };
  p.turn = async (_path, input) => {
    prompts.push(input.prompt);
    const now = input.prompt.split("Now:\n").pop() ?? input.prompt;
    if (now.includes("[Not the owner's words.")) return say(input, "Done: $25.00 is in Predictions now.");
    if (now.includes("Brokerage sent this note when the owner made you")) {
      const answer = await use(input, "ask_user", {
        question: "Hi, I'm Nova: I follow the Fed and what it moves. Where should we start?",
        options: [{ label: "Brief me on the Fed", detail: "What it did last, and what's priced in" }, { label: "Watch the next meeting", detail: "A note the day before" }, { label: "What moves on a cut", detail: "Rates, dollar, crypto" }],
      });
      return say(input, `On it: ${answer.replace(/^The owner answered: /, "")}.`);
    }
    if (/Move \$25/.test(now)) {
      const result = await use(input, "fund_app", { app: "predictions", amount: "25" });
      return say(input, /moved on/.test(result) ? "Okay, I left it." : /^Started/.test(result) ? "Moved $25.00 into Predictions." : "I left it.");
    }
    if (/balance/i.test(now)) return say(input, "Your balance is $250.00.");
    // A long look, to write again while it's on it.
    if (/take your time/i.test(now)) { await new Promise((r) => setTimeout(r, 6_000)); return say(input, "HYPE is up 12% today on volume."); }
    if (/and SOL\?/.test(now)) return say(input, "SOL is up 6%.");
    return say(input, "Hi. I'm here.");
  };
}

/**
 * The yeses the web and this computer hand each other, signed in to the stand-in. A turn this computer runs for the
 * owner's web chat waits for a yes: the account is told while it waits (and the agent's badge counts it), the chat
 * opened partway through shows its card, and the yes given there lets the turn finish and tells the account nothing
 * waits. Then a yes a step on the web (AI credits) left in the account's chat: Allow answers it on the account, and the
 * agent goes on here from what came of it, never from the owner's words again.
 */
async function yesTour(win: BrowserWindow, dir: string, step: Step, log: string[]): Promise<void> {
  const soon = async (ok: () => boolean, ms = 20_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (ok()) return true; await wait(250); }
    return false;
  };
  const replied = (text: string) => `[...document.querySelectorAll(".turn .md")].some((e) => e.innerText.includes(${JSON.stringify(text)}))`;

  // The web asks this computer for Trader's reply while Chief's chat is open here.
  const job = mockWebSay("trader", "Move $25 into Predictions");
  await step("web yes: the computer takes the web's turn", soon(() => mockHooks.waits.length === 1, 30_000));
  const w = mockHooks.waits[0];
  log.push(`web yes told: ${JSON.stringify(w ?? null)}`);
  const trader = JSON.stringify({ agentId: "a-trader", threadId: null });
  await step("web yes: told as Trader's yes in its main chat", !!w && w.kind === "yes" && w.agentId === "a-trader" && w.line === "Move $25.00 into predictions" && JSON.stringify(w.place) === trader && JSON.stringify(w.asked) === trader);
  await step("web yes: Trader's badge counts it", until(win, `[...document.querySelectorAll(".rail-row")].some((r) => r.textContent.includes("Trader") && r.querySelector(".rail-badge")?.textContent === "1")`, 20_000));
  await click(win, ".rail-row", "Trader");
  await step("web yes: the chat opened now shows its card", until(win, `location.pathname === "/agents/trader" && document.querySelector(".approve-what")?.textContent === "Move $25.00 into predictions"`, 10_000));
  await wait(1200);
  await shot(win, dir, "60-web-yes-card");
  await step("web yes: allowed here", click(win, ".approve button", "Allow"));
  await step("web yes: the turn finished here", until(win, replied("Moved $25.00 into Predictions."), 20_000));
  await step("web yes: the account told nothing waits, and the turn over", soon(() => mockHooks.waits.length === 0 && !!job && mockHooks.finished.includes(job.id), 10_000));
  await wait(1200);
  await shot(win, dir, "61-web-yes-done");

  // A step on the web (AI credits) left a yes waiting in Scout's chat on the account.
  mockWebPending("scout", "Move $25 into Predictions", { app: "predictions", amount: "25" });
  await click(win, ".rail-row", "Scout");
  await step("account yes: its card shows here", until(win, `location.pathname === "/agents/scout" && !!document.querySelector(".approve")`, 10_000));
  await wait(1200);
  await shot(win, dir, "62-account-yes-card");
  const before = prompts.length;
  await step("account yes: allowed here", click(win, ".approve button", "Allow"));
  await step("account yes: answered on the account", until(win, `!document.querySelector(".approve")`, 10_000));
  await step("account yes: the agent goes on here", until(win, replied("Done: $25.00 is in Predictions now."), 20_000));
  await step("account yes: no 'isn't waiting' error", until(win, `!document.body.textContent.includes("isn't waiting any more")`, 2_000));
  const told = prompts.slice(before).find((x) => x.includes("[Not the owner's words."));
  log.push(`account yes: the AI was told: ${(told?.split("Now:\n").pop() ?? "nothing").replace(/\s+/g, " ").slice(0, 400)}`);
  await step("account yes: told what came of the step, not the owner's words again", !!told && told.includes("- Move $25.00 into predictions: Started. Add to Polymarket: $25.00, done.") && !!told.split("Now:\n").pop()?.startsWith("[Not the owner's words."));
  await wait(1200);
  await shot(win, dir, "63-account-yes-done");

  // A new agent made on the web, its chat opened there: this computer says its hello, a question that waits here.
  const nova = mockWebNewAgent("Nova");
  await step("hello: the computer asks the new agent's question", soon(() => mockHooks.waits.some((x) => x.kind === "question" && x.agentId === nova.agent.id), 30_000));
  win.webContents.send("navigate", `/agents/${nova.agent.id}`);
  await step("hello: its question shows here", until(win, `!!document.querySelector(".ask-card") && document.body.textContent.includes("I'm Nova")`, 15_000));
  await wait(1200);
  await shot(win, dir, "64-hello-question");
  await step("hello: answered here", click(win, ".ask-option", "Brief me on the Fed"));
  await step("hello: the agent goes on", until(win, replied("On it: Brief me on the Fed."), 20_000));
  await step("hello: nothing waits any more", soon(() => mockHooks.waits.length === 0 && mockHooks.finished.includes(nova.job.id), 10_000));

  // The owner asks Trader for a move on the web, then writes again there instead of giving the yes.
  await click(win, ".rail-row", "Chief");
  await until(win, `location.pathname === "/agents/chief"`, 5_000);
  const done = mockHooks.finished.length;
  mockWebSay("trader", "Move $25 into Predictions");
  await step("again: the computer holds Trader's yes", soon(() => mockHooks.waits.some((x) => x.agentId === "a-trader" && x.kind === "yes"), 30_000));
  mockWebWrite("trader", "Actually, what's my balance?");
  await step("again: the yes is set aside, as when the owner writes on the web", soon(() => mockHooks.waits.length === 0, 15_000));
  await step("again: the new words get their own turn", soon(() => mockHooks.finished.length >= done + 2, 40_000));
  await click(win, ".rail-row", "Trader");
  await until(win, `location.pathname === "/agents/trader"`, 5_000);
  await until(win, replied("Your balance is $250.00."), 10_000);
  const order = JSON.parse(await win.webContents.executeJavaScript(`JSON.stringify([...document.querySelectorAll(".bubble, .turn .md")].map((e) => e.innerText.trim()).slice(-4))`)) as string[];
  log.push(`again: the chat reads ${JSON.stringify(order)}`);
  await step("again: each reply under the words it answers", JSON.stringify(order) === JSON.stringify(["Move $25 into Predictions", "Okay, I left it.", "Actually, what's my balance?", "Your balance is $250.00."]));
  await wait(1200);
  await shot(win, dir, "65-wrote-again");

  // Writing while the agent works: the message waits, faded, and goes once the turn is done.
  await step("queue: a long turn", say(win, "Take your time: what's going on with HYPE?"));
  await until(win, WORKING, 5_000);
  await step("queue: written while it works", say(win, "and SOL?"));
  await step("queue: it waits, faded", until(win, `[...document.querySelectorAll(".mine.is-queued .bubble")].some((e) => e.textContent === "and SOL?") && document.querySelector(".queued-line")?.textContent.includes("Queued")`, 3_000));
  await wait(400);
  await shot(win, dir, "66-queued");
  await step("queue: it goes once the turn is done", until(win, `${replied("SOL is up 6%.")} && !document.querySelector(".mine.is-queued")`, 30_000));
  const after = JSON.parse(await win.webContents.executeJavaScript(`JSON.stringify([...document.querySelectorAll(".bubble, .turn .md")].map((e) => e.innerText.trim()).slice(-4))`)) as string[];
  log.push(`queue: the chat reads ${JSON.stringify(after)}`);
  await step("queue: in order", JSON.stringify(after) === JSON.stringify(["Take your time: what's going on with HYPE?", "HYPE is up 12% today on volume.", "and SOL?", "SOL is up 6%."]));

  // @ offers Brokerage's apps and the connectors, each in its own group.
  await win.webContents.executeJavaScript(`(() => { const ta = document.querySelector("#chat-text"); ta.focus(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(ta, "@"); ta.setSelectionRange(1, 1); ta.dispatchEvent(new Event("input", { bubbles: true })); ta.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true })); })()`);
  await step("tags: the @ menu opens", until(win, `!!document.querySelector(".mention-menu")`, 5_000));
  await wait(900);
  const groups = JSON.parse(await win.webContents.executeJavaScript(`JSON.stringify([...document.querySelectorAll(".mention-group")].map((e) => e.textContent))`)) as string[];
  const rows = JSON.parse(await win.webContents.executeJavaScript(`JSON.stringify([...document.querySelectorAll(".mention .mention-label")].map((e) => e.textContent))`)) as string[];
  log.push(`tags: groups ${JSON.stringify(groups)}, rows ${JSON.stringify(rows)}`);
  await step("tags: apps and connectors in groups of their own", groups.includes("Apps") && groups.includes("Connectors") && ["Perps", "Predictions", "Options", "Spot"].every((x) => rows.includes(x)));
  await win.webContents.executeJavaScript(`(() => { const m = document.querySelector(".mention-menu"); if (m) m.scrollTop = m.scrollHeight; })()`);
  await wait(500);
  await shot(win, dir, "67-tags-menu");
  await win.webContents.executeJavaScript(`(() => { const ta = document.querySelector("#chat-text"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(ta, ""); ta.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await wait(300);
}

export async function tour(dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) return;
  const log: string[] = [];
  const step: Step = async (name, ok) => { log.push(`${name}: ${(await ok) ? "ok" : "MISSED"}`); };
  const ai = (process.env.BROKERAGE_TOUR_AI || "codex").toLowerCase();
  const NAMES: Record<string, string> = { claude: "Claude", codex: "Codex", grok: "Grok", opencode: "OpenCode", kimi: "Kimi", cursor: "Cursor", copilot: "GitHub Copilot" };
  const AI = NAMES[ai] ?? "Codex";
  if (process.env.BROKERAGE_TOUR_ONLY === "yes") standInAi(ai);

  await until(win, `!!document.querySelector(".ob-head")`);
  await wait(1500);
  await shot(win, dir, "01-welcome");
  // The quieter way first: no sign-in, the team works here on this computer's AI.
  await step("skip", click(win, "button", "Skip for now"));
  await until(win, `!!document.querySelector(".ai-choose")`, 40_000);
  await wait(800);
  await shot(win, dir, "03-ai");
  // The AIs that aren't on this computer, under "More AIs".
  if (await click(win, ".ai-more", "More AIs")) {
    await wait(600);
    await shot(win, dir, "03b-more-ais");
    log.push(`ai list: ${await win.webContents.executeJavaScript(`[...document.querySelectorAll(".ai-row .ai-name")].map((e) => e.textContent).join(", ")`)}`);
    await click(win, ".ai-more", "Fewer AIs");
    await wait(300);
  }
  await step(`picked ${AI}`, click(win, ".ai-choose", AI));
  await wait(1500);
  await shot(win, dir, "04-ai-picked");
  await step("continue", click(win, "button", "Continue"));
  // Skipped signing in: the accounts to bring, then the team.
  await step("accounts", until(win, `document.body.textContent.includes("Bring your own accounts")`, 10_000));
  await wait(1500);
  await shot(win, dir, "04b-accounts");
  await step("accounts: continue", click(win, ".ob-accounts > button", "Continue"));
  await until(win, `document.body.textContent.includes("Meet your team")`);
  await wait(1500);
  await shot(win, dir, "05-team-intro");
  await step("say hi", click(win, "button", "Say hi to Chief"));
  await until(win, `!!document.querySelector(".desk")`);
  await wait(2500);
  await shot(win, dir, "05b-chat-here");
  if (process.env.BROKERAGE_TOUR_ONLY === "browser") {
    await browserTour(win, dir, step, log);
    writeFileSync(join(dir, "tour.txt"), `${log.join("\n")}\n`);
    app.quit();
    return;
  }
  if (process.env.BROKERAGE_TOUR_TURN === "1") {
    // A real turn on this computer's AI, with no account: the team kept here answers.
    await step("here: turn", say(win, "Reply in one short line: who are you, and what can you do for me right now?"));
    await wait(1500);
    await step("here: turn done", until(win, `!(${WORKING})`, 240_000));
    await wait(1200);
    await shot(win, dir, "05b2-turn-here");
    log.push(`here: reply: ${await win.webContents.executeJavaScript(`[...document.querySelectorAll(".turn .md")].map((e) => e.innerText).pop()?.replace(/\\s+/g, " ").slice(0, 300) ?? "none"`)}`);
  }
  // A room on this computer: two of the team in one chat.
  await step("here: new room", click(win, ".rail-add", ""));
  await until(win, `!!document.querySelector(".room-pick")`, 5_000);
  await click(win, ".room-pick-row", "Chief");
  await click(win, ".room-pick-row", "Scout");
  await wait(500);
  await shot(win, dir, "05c-new-room");
  await step("here: room open", click(win, "button", "Open the room"));
  await until(win, `!!document.querySelector(".chat.is-room")`, 5_000);
  await wait(1200);
  await shot(win, dir, "05d-room-here");
  // The computer's connectors, as their own place.
  await step("connectors", click(win, "a.place", "Connectors"));
  await wait(1500);
  await shot(win, dir, "05f-connectors");
  // The marketplace has its own place too; a computer that isn't connected is asked to sign in for it.
  await step("market here", click(win, "a.place", "Marketplace"));
  await step("market here: asks to sign in", until(win, `!!document.querySelector(".money-gate") && document.body.textContent.includes("marketplace")`, 8_000));
  await wait(800);
  await shot(win, dir, "05g-market-signed-out");
  // Then signing in, from the sidebar: the code, approved, and the team carried in.
  await step("sign in", click(win, ".side-account .side-in", "Sign in"));
  await until(win, `!!document.querySelector(".money-gate")`, 10_000);
  await step("sign in: code", click(win, ".money-gate button", "Sign in"));
  await until(win, `!!document.querySelector(".money-gate .ob-code")`, 10_000);
  await wait(600);
  await shot(win, dir, "02-connect");
  await step("linked", until(win, `location.pathname.startsWith("/agents/") && !!document.querySelector(".desk")`, 30_000));
  await wait(1500);
  await shot(win, dir, "05e-team-signed-in");
  await step("chief", click(win, ".rail-row, a.agent-row", "Chief"));
  await until(win, `!!document.querySelector(".desk .chat-head")`, 10_000);
  await wait(2500);
  await shot(win, dir, "06-chat");
  if (process.env.BROKERAGE_TOUR_ONLY === "yes") {
    await yesTour(win, dir, step, log);
    writeFileSync(join(dir, "tour.txt"), `${log.join("\n")}\n`);
    app.quit();
    return;
  }
  await notifyTour(win, dir, step, log);
  if (process.env.BROKERAGE_TOUR_ONLY === "notify") {
    writeFileSync(join(dir, "tour.txt"), `${log.join("\n")}\n`);
    app.quit();
    return;
  }
  // The agent's own AI, from its chat's header.
  await step("agent's AI", click(win, ".engine", AI));
  await until(win, `!!document.querySelector(".engine-dialog")`, 5_000);
  await wait(900);
  await shot(win, dir, "06b-agent-ai");
  log.push(`agent's AI dialog: ${await win.webContents.executeJavaScript(`(document.querySelector(".engine-dialog")?.innerText ?? "missing").replace(/\\s+/g, " ").slice(0, 300)`)}`);
  await win.webContents.executeJavaScript(`document.querySelector('.engine-dialog [aria-label="Close"]')?.click()`);
  await wait(500);
  // @ and / in the chat box: the suggestions, then closed again.
  await win.webContents.executeJavaScript(`(() => { const ta = document.querySelector("#chat-text"); ta.focus(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(ta, "@"); ta.setSelectionRange(1, 1); ta.dispatchEvent(new Event("input", { bubbles: true })); ta.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true })); })()`);
  await until(win, `!!document.querySelector(".mention-menu")`, 5_000);
  await wait(900);
  await shot(win, dir, "06d-mentions");
  log.push(`@ menu: ${await win.webContents.executeJavaScript(`[...document.querySelectorAll(".mention-label")].map((e) => e.textContent).join(", ")`)}`);
  log.push(`@ menu coin marks: ${await win.webContents.executeJavaScript(`document.querySelectorAll(".mention .coin-mark").length`)}`);
  await win.webContents.executeJavaScript(`(() => { const ta = document.querySelector("#chat-text"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(ta, "/"); ta.setSelectionRange(1, 1); ta.dispatchEvent(new Event("input", { bubbles: true })); ta.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true })); })()`);
  await wait(700);
  log.push(`/ menu: ${await win.webContents.executeJavaScript(`[...document.querySelectorAll(".mention-label")].map((e) => e.textContent).join(", ")`)}`);
  await win.webContents.executeJavaScript(`(() => { const ta = document.querySelector("#chat-text"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(ta, ""); ta.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await wait(300);
  // The agent's settings, beside its chat (the web's panel, with this computer's AI as its Brain).
  await win.webContents.executeJavaScript(`document.querySelector(".chat-gear")?.click()`);
  await until(win, `!!document.querySelector(".set-panel")`, 5_000);
  await wait(900);
  await shot(win, dir, "06c-settings");
  // Its connectors: this computer's, with the form for one more right there when there are none.
  await win.webContents.executeJavaScript(`[...document.querySelectorAll(".set-panel button, .set-panel [role=button]")].find((b) => b.textContent.includes("Connectors"))?.click()`);
  await wait(900);
  await step("settings connectors: this computer's services named", until(win, `(document.querySelector(".cx-part")?.innerText ?? "").includes("Coinbase, Robinhood and more")`, 5_000));
  await shot(win, dir, "06e-settings-connectors");
  // Where it trades: back to the settings, then that page.
  await win.webContents.executeJavaScript(`document.querySelector(".set-back, .set-panel [aria-label='Back'], .set-panel .back")?.click()`);
  await wait(500);
  await win.webContents.executeJavaScript(`[...document.querySelectorAll(".set-panel .set-row")].find((b) => b.textContent.includes("Where it trades"))?.click()`);
  await wait(900);
  await shot(win, dir, "06f-settings-venues");
  await win.webContents.executeJavaScript(`document.querySelector(".set-back")?.click()`);
  await wait(500);
  await win.webContents.executeJavaScript(`[...document.querySelectorAll(".set-panel .set-row")].find((b) => b.textContent.includes("Research"))?.click()`);
  await wait(900);
  await shot(win, dir, "06g-settings-research");
  log.push(`settings research: ${await win.webContents.executeJavaScript(`[...document.querySelectorAll(".set-panel .skill-name")].map((e) => e.textContent).join(", ") || "missing"`)}`);
  log.push(`settings venues: ${await win.webContents.executeJavaScript(`[...document.querySelectorAll(".vn-cat")].map((c) => c.querySelector(".vn-name").textContent + ": " + [...c.querySelectorAll(".vn-label")].map((x) => x.textContent).join(" > ")).join(" | ") || "missing"`)}`);
  log.push(`settings connectors: ${await win.webContents.executeJavaScript(`(document.querySelector(".cx-part")?.innerText ?? "missing").replace(/\\s+/g, " ").slice(0, 200)`)}`);
  log.push(`settings brain: ${await win.webContents.executeJavaScript(`(document.querySelector(".set-group .set-row")?.innerText ?? "missing").replace(/\\s+/g, " ")`)}`);
  await win.webContents.executeJavaScript(`document.querySelector(".set-close")?.click()`);
  await wait(400);
  // Where the window drags from.
  const regions = await win.webContents.executeJavaScript(
    `JSON.stringify(Object.fromEntries([".window", ".side", ".island", ".chat-head", ".rail-head", ".chat-head button"].map((q) => { const el = document.querySelector(q); return [q, el ? getComputedStyle(el).getPropertyValue("-webkit-app-region") || getComputedStyle(el).webkitAppRegion : "missing"]; })))`,
  );
  log.push(`drag regions: ${regions}`);

  await browserTour(win, dir, step, log);

  if (process.env.BROKERAGE_TOUR_TURN === "1") {
    await step("turn: balance", say(win, "Read my balances, then tell me in one short line."));
    await until(win, WORKING, 10_000);
    await wait(4000);
    await shot(win, dir, "07-turn-working");
    await step("turn: balance done", until(win, `!(${WORKING})`, 240_000));
    await wait(2500);
    await shot(win, dir, "08-turn-balance");
    await step("turn: a move", say(win, "Move $5 from my balance into Predictions."));
    await step("turn: asks for a yes", until(win, `!!document.querySelector(".approve")`, 240_000));
    await wait(1000);
    await shot(win, dir, "09-turn-approve");
    await step("turn: approved", click(win, ".approve button", "Allow"));
    await step("turn: move done", until(win, `!(${WORKING})`, 240_000));
    await wait(2500);
    await shot(win, dir, "10-turn-moved");
    await step("turn: tools", say(win, "Without calling any tool, list the names of every tool you can call, one per line."));
    await until(win, WORKING, 10_000);
    await step("turn: tools done", until(win, `!(${WORKING})`, 240_000));
    await wait(2500);
    await shot(win, dir, "10b-turn-tools");
  }

  await step("improve", click(win, "a.place", "Self Improvement"));
  await until(win, `!!document.querySelector(".lesson:not(.is-skel)")`);
  await wait(1200);
  await shot(win, dir, "11-improve");
  // A lesson, opened: the chat moments it rests on, the scores and the prompt preview, with the Teacher.
  await step("improve: open a lesson", click(win, "button", "Where it came from"));
  await step("improve: lesson shown", until(win, `!!document.querySelector(".lesson-dialog .moment")`, 8_000));
  await wait(1200);
  await shot(win, dir, "11b-improve-lesson");
  await win.webContents.executeJavaScript(`document.querySelector('.lesson-dialog [aria-label="Close"]')?.click()`);
  await wait(700);
  await step("improve: options", click(win, ".improve-places .tab", "Options"));
  await step("improve: options shown", until(win, `!!document.querySelector(".improve-options")`, 5_000));
  await wait(1200);
  await shot(win, dir, "11c-improve-options");
  await step("settings", click(win, "a.place", "Settings"));
  await until(win, `!!document.querySelector(".dsk-sec")`);
  await wait(4000);
  await shot(win, dir, "12-settings");
  // Signed in: the web chats' AI, with the model, the credits and what they paid for.
  await step("settings: the model and credits", until(win, `(() => { const t = document.body.innerText; return t.includes("GLM 5.3, by Z.ai") && t.includes("What your credits paid for") && t.includes("$2.30 in the last 30 days"); })()`, 8_000));
  await step("settings: pick a model", click(win, "button.row", "Model"));
  await until(win, `!!document.querySelector(".model-list")`, 5_000);
  await wait(600);
  await shot(win, dir, "12b-models");
  await step("settings: the pick sticks", (async () => {
    await click(win, ".model-row", "Claude Sonnet 5.5");
    return until(win, `document.body.innerText.includes("Claude Sonnet 5.5, by Anthropic") && !document.querySelector(".model-list")`, 5_000);
  })());
  await step("settings: what the credits paid for", click(win, "button.row", "What your credits paid for"));
  await until(win, `document.querySelectorAll(".usage-row").length === 2`, 5_000);
  await wait(600);
  await shot(win, dir, "12c-usage");
  await win.webContents.executeJavaScript(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await wait(500);
  // Usage data can be turned off for this computer (analytics never start in a walkthrough, so it reads as shared).
  await step("settings: usage data", until(win, `(() => { const t = document.body.innerText; return t.includes("Usage data") && t.includes("Don't share"); })()`, 5_000));
  await win.webContents.executeJavaScript(`scrollTo({ top: document.documentElement.scrollHeight })`);
  await wait(800);
  await shot(win, dir, "13-settings-end");
  await step("agents", click(win, "a.place", "Agents"));
  await wait(2500);
  await shot(win, dir, "14-team");
  // The plans: Hosted is coming soon, so the page says so and offers no payment.
  await step("plans", click(win, ".rail-foot-links a", "Hosting"));
  await until(win, `!!document.querySelector(".plans-compare")`, 8_000);
  await wait(1200);
  await shot(win, dir, "14b-plans");
  await step("plans: hosted coming soon", until(win, `!!document.querySelector(".plans-soon") && ![...document.querySelectorAll("button")].some((b) => b.textContent?.includes("Continue with Hosted"))`, 5_000));
  // The marketplace, from its place in the sidebar.
  await step("market", click(win, "a.place", "Marketplace"));
  await step("market: listings", until(win, `!document.querySelector(".money-gate") && document.querySelectorAll(".market-card, .listing, [class*='market'] li").length > 0`, 10_000));
  await wait(1000);
  await shot(win, dir, "14d-market");
  // Connectors, signed in: the account's part first, then what's on this computer.
  await step("connectors signed in", click(win, "a.place", "Connectors"));
  await step("connectors: account part", until(win, `!!document.querySelector(".cx-embedded .cx-account-row")`, 10_000));
  await wait(1000);
  await step("connectors: Coinbase on this computer, CoinMarketCap on the account, no app card", until(win, `[...document.querySelectorAll(".cn-grid .cn-name")].some((e) => e.textContent === "Coinbase") && [...document.querySelectorAll(".cx-embedded .cx-card .cx-name")].some((e) => e.textContent === "CoinMarketCap") && !document.querySelector(".cx-embedded .cx-pair")`, 5_000));
  await shot(win, dir, "14e-connectors-account");
  log.push(`connectors signed in: ${await win.webContents.executeJavaScript(`[...document.querySelectorAll(".cx-section-title, .dsk-sec-head")].map((e) => e.textContent).join(" | ")`)}`);
  await step("agents again", click(win, "a.place", "Agents"));
  await wait(1500);

  // The money places, the web's own screens (Hyperliquid's and Polymarket's public data, the stand-in's account).
  await step("home", click(win, "a.place", "Home"));
  await step("home: balance", until(win, `!!document.querySelector(".balance-amount") && !document.querySelector(".balance-skel")`, 15_000));
  await wait(2500);
  await shot(win, dir, "20-home");
  await step("home: deposit", click(win, ".balance-actions button", "Deposit"));
  await until(win, `!!document.querySelector("[role=dialog]")`, 5_000);
  await wait(1500);
  await shot(win, dir, "20b-deposit");
  log.push(`deposit dialog: ${await win.webContents.executeJavaScript(`(document.querySelector("[role=dialog]")?.innerText ?? "missing").replace(/\\s+/g, " ").slice(0, 300)`)}`);
  await win.webContents.executeJavaScript(`document.querySelector('[role=dialog] [aria-label="Close"]')?.click()`);
  await wait(600);
  await step("perps", click(win, "a.place", "Perps"));
  await wait(6000);
  await shot(win, dir, "21-perps");
  // The venues' trading keys: made and kept by the main process, which signs a Hyperliquid action and refuses the rest.
  const keyed = await win.webContents.executeJavaScript(`(async () => {
    const k = window.brokerage.keys;
    const made = await k.create("hl", "agent:0xtour", Date.now() + 86400000);
    const domain = { name: "Exchange", version: "1", chainId: 1337, verifyingContract: "0x0000000000000000000000000000000000000000" };
    const types = { Agent: [{ name: "source", type: "string" }, { name: "connectionId", type: "bytes32" }] };
    const sig = await k.signTypedData("hl", "agent:0xtour", { domain, types, primaryType: "Agent", message: { source: "a", connectionId: "0x" + "ab".repeat(32) } });
    const refused = await k.signTypedData("hl", "agent:0xtour", { domain: { ...domain, chainId: 42161 }, types, primaryType: "Agent", message: {} }).then(() => false, () => true);
    await k.forget("hl", "agent:0xtour");
    return { address: /^0x[0-9a-f]{40}$/.test(made.address), signed: /^0x[0-9a-f]{130}$/.test(sig), refused, gone: (await k.load("hl", "agent:0xtour")) === null };
  })()`) as { address: boolean; signed: boolean; refused: boolean; gone: boolean };
  await step("trading keys: kept and used by the main process", keyed.address && keyed.signed && keyed.refused && keyed.gone);
  // The browser opened beside a money screen: the screen keeps working in the narrower island.
  await step("perps: browser beside it", click(win, ".place-web", "Browser"));
  await until(win, `!!document.querySelector(".bw")`, 5_000);
  await wait(1500);
  await shot(win, dir, "21b-perps-browser");
  log.push(`perps with the browser: island scrolls sideways ${await win.webContents.executeJavaScript(`(() => { const i = document.querySelector(".island"); return i.scrollWidth > i.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1; })()`)}`);
  await click(win, ".bw-close", "");
  await wait(500);
  await step("spot", click(win, "a.place", "Spot"));
  await wait(5000);
  await shot(win, dir, "22-spot");
  await step("predictions", click(win, "a.place", "Predictions"));
  // The coins' live prices stream through the main process (the stand-in's made-up feed).
  await step("predictions: live prices", until(win, `!!document.querySelector(".pm-coin-name small") && !document.querySelector(".pm-coin-name small .skel, .pm-coin-name small [aria-hidden]") && /\\$/.test(document.querySelector(".pm-coin-name small").textContent)`, 15_000));
  await wait(2500);
  log.push(`live prices: ${await win.webContents.executeJavaScript(`[...document.querySelectorAll(".pm-coin-name")].map((e) => e.textContent).join(" | ")`)}`);
  await shot(win, dir, "23-predictions");
  // One event, by its address: the [slug] page, read from Polymarket.
  await win.webContents.executeJavaScript(`window.history.pushState(null, "", "/predictions/presidential-election-winner-2028"); window.dispatchEvent(new PopStateEvent("popstate"))`);
  await wait(6000);
  await shot(win, dir, "23b-event");
  await step("options", click(win, "a.place", "Options"));
  await wait(5000);
  await shot(win, dir, "24-options");
  // The picked option's book is a narrow column beside the chain, which keeps its width (no page style may widen it).
  await step("options: book beside the chain", until(win, `(() => { const b = document.querySelector(".pm-book")?.getBoundingClientRect(); const c = document.querySelector(".oc-scroll")?.getBoundingClientRect(); return !!b && !!c && b.width < 300 && c.width > 300 && b.left > c.right; })()`, 5_000));
  await step("history", click(win, "a.place", "History"));
  await wait(2000);
  await shot(win, dir, "25-history");
  log.push(`money errors on screen: ${await win.webContents.executeJavaScript(`[...document.querySelectorAll(".form-error, [role=alert]")].map((e) => e.textContent).join(" | ") || "none"`)}`);

  // The other theme.
  nativeTheme.themeSource = nativeTheme.shouldUseDarkColors ? "light" : "dark";
  await wait(1200);
  await step("home other", click(win, "a.place", "Home"));
  await wait(2500);
  await shot(win, dir, "26-home-other");
  await step("perps other", click(win, "a.place", "Perps"));
  await wait(4000);
  await shot(win, dir, "27-perps-other");
  await step("agents other", click(win, "a.place", "Agents"));
  await wait(1500);
  await shot(win, dir, "15-team-other");
  await step("trader", click(win, "a", "Trader"));
  await wait(2500);
  await shot(win, dir, "16-chat-other");
  // The browser in this theme, opened by the person: the last page the agent left.
  await step("browser other", click(win, ".place-web", "Browser"));
  await until(win, `!!document.querySelector(".bw .bw-page")`, 5_000);
  await wait(1500);
  await shot(win, dir, "45-browser-other");
  await click(win, ".bw-close", "");
  await wait(500);
  await step("improve other", click(win, "a.place", "Self Improvement"));
  await wait(1500);
  await shot(win, dir, "17-improve-other");
  await step("settings other", click(win, "a.place", "Settings"));
  await wait(3000);
  await shot(win, dir, "18-settings-other");

  // Disconnected while on a money place: it asks to sign in there, and the device link brings the screen back.
  await step("spot again", click(win, "a.place", "Spot"));
  await wait(2000);
  await win.webContents.executeJavaScript(`window.brokerage.link.disconnect()`);
  await step("gate", until(win, `!!document.querySelector(".money-gate")`, 10_000));
  await wait(1200);
  await shot(win, dir, "28-gate");
  await step("gate: sign in", click(win, ".money-gate button", "Sign in"));
  await step("gate: code", until(win, `!!document.querySelector(".money-gate .ob-code")`, 10_000));
  await wait(800);
  await shot(win, dir, "29-gate-code");
  await step("gate: signed in again", until(win, `!document.querySelector(".money-gate")`, 30_000));
  await wait(4000);
  await shot(win, dir, "30-spot-back");
  writeFileSync(join(dir, "tour.txt"), `${log.join("\n")}\n`);
  app.quit();
}
