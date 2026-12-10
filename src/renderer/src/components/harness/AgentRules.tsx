import { IconLock } from "@/components/kit/house-icons";
import { APPS, rulesWords, usd, type AgentView } from "@/lib/harness";

/** An agent's rules at a glance: "Asks first · $100" (the most it puts into one trade), "On its own", "Research only". */
export function rulesShort(a: AgentView): string {
  const acting = APPS.filter((x) => x.id !== "wallet" && (a.access[x.id] ?? "ask") !== "none");
  if (!acting.length) return "Research only";
  const own = acting.every((x) => a.access[x.id] === "full");
  return `${own ? "On its own" : "Asks first"}${a.limits.perTrade != null ? ` · ${usd(a.limits.perTrade)}` : ""}`;
}

/** The same in its chat's header, behind the lock its settings use for them; the whole sentence shows on hover. */
export function AgentRules({ agent }: { agent: AgentView }) {
  return (
    <span className="chat-rules" title={rulesWords(agent)}>
      <IconLock />
      {rulesShort(agent)}
    </span>
  );
}
