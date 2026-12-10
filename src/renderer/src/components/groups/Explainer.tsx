"use client";

/**
 * What Groups is, for someone who has none yet: the chat first, the agent that trades your calls, the daily round on
 * top, the scores, and the two ways in. Nothing here shows up anywhere else: Groups waits in its own place for whoever
 * wants it.
 */
const STEPS: { art: string; title: string; line: string }[] = [
  { art: "/puffs/scout-phone.webp", title: "Your group chat", line: "Talk markets with your friends, any time. It's always open." },
  { art: "/puffs/trader-basket.webp", title: "Your agent trades your calls", line: "It reads what you write and trades your calls from your balance, shorts included." },
  { art: "/puffs/chief-stopwatch.webp", title: "Take a Chance, once a day", line: "An extra on top: a ping at any hour and two minutes for everyone's call." },
  { art: "/puffs/pick-bubblegum-trophy.webp", title: "Scores and your feed", line: "Who called it, who leads, and what your groups' agents bought." },
];

export function Explainer({ onStart, onJoin }: { onStart: () => void; onJoin: () => void }) {
  return (
    <div className="page groups-intro">
      <header className="gi-head">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="gi-art" src="/puffs/groups-together.webp" alt="" width={640} height={189} draggable={false} />
        <h1 className="gi-title">
          Let your group chat take a Chance
          <span className="gi-title-tone">and may the best call win</span>
        </h1>
        <p className="t-line gi-line">A group chat for traders. Everyone posts their calls, each person&apos;s own agent trades theirs, and the group keeps score.</p>
      </header>

      <ol className="gi-steps">
        {STEPS.map((s) => (
          <li key={s.title} className="gi-step">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={s.art} alt="" width={132} height={132} draggable={false} />
            <h2 className="gi-step-title">{s.title}</h2>
            <p className="gi-step-line">{s.line}</p>
          </li>
        ))}
      </ol>

      <div className="gi-acts">
        <button type="button" className="pill pill-ink" onClick={onStart}>Start a group</button>
        <button type="button" className="text-action" onClick={onJoin}>Join with a link</button>
      </div>
    </div>
  );
}
