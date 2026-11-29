/**
 * This computer answering for the account: while it's signed in, it asks Brokerage for the turns the owner's web
 * chats owe (when they chose their own AI in Settings) and answers each on the AI picked for that agent here, as a
 * turn started here would be. Asking is how the account knows this computer is there, so it keeps asking while a turn
 * runs; each finished turn is reported, and leaves the queue. A yes or a question such a turn waits on is told to the
 * account as it comes and goes (./held), so the web chat says it waits here.
 */
import type { RunnerJob } from "@shared/contract";
import { answerFromWeb } from "./agents";
import { request } from "./server";
import { secrets } from "./store";

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const doing = new Set<string>();
let started = false;

export function startRunner(): void {
  if (started) return;
  started = true;
  void loop();
}

async function loop(): Promise<void> {
  for (;;) {
    if (!secrets.token()) { await pause(10_000); continue; }
    const began = Date.now();
    try {
      const r = await request<{ job?: RunnerJob }>("/api/desktop/runner?wait=20", { timeoutMs: 30_000 });
      const job = r?.job;
      if (job && !doing.has(job.id)) {
        doing.add(job.id);
        void answerFromWeb(job)
          .catch(() => {})
          .finally(() => {
            doing.delete(job.id);
            void request("/api/desktop/runner", { body: { job: job.id } }).catch(() => {});
          });
      }
      // Never ask more than every few seconds, whatever the answer.
      const spent = Date.now() - began;
      if (spent < 4_000) await pause(4_000 - spent);
    } catch {
      await pause(10_000);
    }
  }
}
