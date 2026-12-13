// Copied into each temporary renderer by compare.py.
import { nav } from "./router";

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const frame = () => new Promise<number>(resolve => requestAnimationFrame(resolve));
const painted = async (target: string) => {
  const started = Date.now();
  while (!document.querySelector(target)) {
    if (Date.now() - started > 4000) throw new Error("Missing " + target + " at " + location.pathname);
    await frame();
  }
  await frame();
  await frame();
};

export async function run(report: (data: object) => Promise<void>) {
  await painted(".desk");
  await report({ stage: "paint", visible: document.visibilityState });
  const api = window.brokerage;
  const team = () => api.api("/api/harness/agents");
  const initial = await team();
  if (initial.agents.length < 1) throw new Error("No starter team");
  if (!(await api.api("/api/harness/agents/chief")).agent?.id) throw new Error("Missing chief");
  let seen = false;
  const off = api.onSession(() => { seen = true; });
  await api.setNotify(false);
  for (let i = 0; i < 50 && !seen; ++i) await sleep(10);
  off();
  if (!seen) throw new Error("Native session event was lost");
  await sleep(600);
  await report({ stage: "idle", agents: initial.agents.length });
  await sleep(1200);
  await report({ stage: "busy" });
  async function latency(op: () => Promise<unknown>) {
    const samples = [];
    for (let i = 0; i < 160; ++i) {
      const t = performance.now();
      await op();
      samples.push(performance.now() - t);
    }
    return samples;
  }
  const session = await latency(api.session);
  const localTeam = await latency(team);
  const navTime: number[] = [], gaps: number[] = [], timers: number[] = [];
  let active = true;
  let previous = await frame();
  let tick = performance.now();
  const interval = setInterval(() => {
    const t = performance.now();
    timers.push(Math.max(0, t - tick - 20));
    tick = t;
  }, 20);
  function trace(t: number) {
    if (!active) return;
    if (t > previous) gaps.push(t - previous);
    previous = t;
    requestAnimationFrame(trace);
  }
  requestAnimationFrame(trace);
  for (let i = 0; i < 16; ++i) {
    const t = performance.now();
    nav.push(i % 2 ? "/agents/chief" : "/connectors");
    await painted(i % 2 ? ".desk" : ".connectors .cx-grid:not([aria-busy])");
    navTime.push(performance.now() - t);
    await sleep(140);
  }
  active = false;
  clearInterval(interval);
  if (gaps.length < 20 || document.hidden) throw new Error("Window was throttled");
  await report({ stage: "finish", session, localTeam, navTime, gaps, timers });
}
