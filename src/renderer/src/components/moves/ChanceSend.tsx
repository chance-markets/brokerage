"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { HoldButton } from "@/components/harness/Hold";
import { IconClose, IconFind, IconNext } from "@/components/kit/house-icons";
import { Avatar } from "@/components/profile/Avatar";
import { useBunker } from "@/components/providers/BunkerProvider";
import { transferDollars, usernamePrefix, usernameQuery, type ChanceRecipient } from "@/lib/chanceSend";
import { unitsToDecimal } from "@/lib/format";
import type { Quote } from "@/lib/moves";
import { AmountField, typed6, useStart } from "./money";
import { useLiveQuote } from "./useLiveQuote";

export type ChanceReview = {
  step: "recipient" | "transfer";
  wallet: string;
  recipient: ChanceRecipient;
  quote: Quote;
};

function Person({ person, large }: { person: ChanceRecipient; large?: boolean }) {
  return (
    <>
      <span className="chance-profile"><Avatar avatar={person.avatar} size={large ? 84 : 44} /></span>
      <span className="send-identity">
        <bdi dir="auto">{person.nickname}</bdi>
        <span dir="ltr">@{person.username}</span>
      </span>
    </>
  );
}

type Matches = { query: string; recipients: ChanceRecipient[]; error?: string };

function RecipientSearch({ text, onText, select }: {
  text: string;
  onText: (value: string) => void;
  select: (person: ChanceRecipient) => void;
}) {
  const { api } = useBunker();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [matches, setMatches] = useState<Matches | null>(null);
  const [index, setIndex] = useState(-1);
  const query = usernameQuery(text);
  const valid = usernamePrefix.test(query);
  useEffect(() => {
    if (!valid) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const { recipients } = await api<{ recipients: ChanceRecipient[] }>("/api/profile/recipients?q=" + encodeURIComponent(query));
        if (active) setMatches({ query, recipients });
      } catch (e) {
        if (active) setMatches({ query, recipients: [], error: e instanceof Error ? e.message : "Couldn’t load profiles. Try again." });
      }
    }, 220);
    return () => { active = false; clearTimeout(timer); };
  }, [api, query, valid]);

  const result = matches?.query === query ? matches : null;
  const people = result?.recipients ?? [];
  const update = (value: string) => {
    setIndex(-1);
    if (usernameQuery(value) !== query) setMatches(null);
    onText(value);
  };
  const clear = () => { update(""); input.current?.focus(); };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); clear(); return; }
    if (!people.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = people.length;
      setIndex(e.key === "ArrowDown" ? (index + 1) % n : index <= 0 ? n - 1 : index - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      // Only a highlighted suggestion or an exact handle can be accepted with Enter.
      const person = people[index] ?? people.find((p) => p.username === query);
      if (person) select(person);
    }
  };
  const message = !query ? "" : !valid ? "Use up to 20 letters, numbers or underscores."
    : !result ? "Looking for profiles…" : result.error ?? (people.length ? "" : "No profiles found. Check the username.");
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>To</label>
      <div className="input-wrap recipient-search">
        <IconFind />
        <input ref={input} id={id} className="input" placeholder="Search by username" data-autofocus=""
          role="combobox" aria-controls={id + "-list"} aria-expanded={!!people.length} aria-autocomplete="list"
          aria-activedescendant={people[index] ? id + "-" + index : undefined}
          autoComplete="off" autoCapitalize="off" spellCheck={false} value={text} onChange={(e) => update(e.target.value)} onKeyDown={onKey} />
        {text && <button className="icon-btn" type="button" aria-label="Clear username" onClick={clear}><IconClose /></button>}
      </div>
      <div id={id + "-list"} role="listbox" aria-label="Chance profiles" hidden={!people.length} className="recipient-list">
        {people.map((p, i) => (
          <div className="send-person" role="option" key={p.recipientKey} id={id + "-" + i} aria-selected={index === i}
            data-exact={p.username === query && index < 0 || undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => select(p)}>
            <Person person={p} />
            <IconNext size={18} />
          </div>
        ))}
      </div>
      <span role="status" className={message ? "field-note" : "sr-only"}>{message || (people.length ? people.length + " matching profiles" : "")}</span>
    </div>
  );
}

function Totals({ quote, final }: { quote: Quote; final?: boolean }) {
  return (
    <div className="quote">
      <dl className="facts">
        {final && <><dt>They receive</dt><dd>{transferDollars(quote.lands6)}</dd></>}
        <dt>Network fee</dt><dd className="is-quiet">{transferDollars(quote.fees6)}</dd>
        {!final && quote.debit6 !== quote.amount6 && <><dt>Total debit</dt><dd>{transferDollars(quote.debit6)}</dd></>}
      </dl>
      <div className="quote-lands">
        <span>{final ? "Total debit" : "They receive"}</span>
        <b>{transferDollars(final ? quote.debit6 : quote.lands6)}</b>
      </div>
    </div>
  );
}

export function ChanceSend({ open, review, onReview, onStarted }: {
  open: boolean;
  review: ChanceReview | null;
  onReview: (value: ChanceReview | null) => void;
  onStarted: (id: string) => void;
}) {
  const { balance6, wallet } = useBunker();
  const [recipient, setRecipient] = useState<ChanceRecipient | null>(null);
  const [text, setText] = useState("");
  const [amount, setAmount] = useState("");
  const value = typed6(amount);
  const { quote, error, blocked, kind } = useLiveQuote<Quote>("/api/quote", open && !review && recipient ? {
    kind: "chancesend", username: recipient.username, recipientKey: recipient.recipientKey,
    amount: value ? unitsToDecimal(value, 6) : "max",
  } : null);
  const { start, err, setErr, busy } = useStart(onStarted, review?.quote ?? null);
  const step = useRef<HTMLParagraphElement>(null);
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) { setRecipient(null); setAmount(""); setText(""); setErr(null); }
  }, [open, setErr]);
  useEffect(() => { step.current?.focus(); }, [review?.step]);

  if (review) {
    // Both confirmations refer to the same snapshot. Editing discards it and requests a fresh quote.
    const { recipient: person, quote: price } = review;
    const final = review.step === "transfer";
    const send = () => {
      if (!final || busy || err || !open || wallet !== review.wallet) return;
      void start({ kind: "chancesend", username: person.username, recipientKey: person.recipientKey,
        amount: unitsToDecimal(BigInt(price.amount6), 6), maxDebit6: price.debit6 });
    };
    return (
      <>
        <p className="send-step" tabIndex={-1} ref={step}>Step {final ? 2 : 1} of 2</p>
        <div className={final ? "send-person send-picked" : "send-person send-recipient"}>
          <Person person={person} large={!final} />
        </div>
        {final ? <>
          <Totals quote={price} final />
          <p className="t-small">You can’t undo this transfer.</p>
        </> : <p className="send-check">Check the @username before sending <b>{transferDollars(price.amount6)}</b>. Other people can use the same nickname.</p>}
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="actions send-actions">
          <button type="button" disabled={busy} className="pill pill-lg pill-tone" onClick={() => {
            setErr(null);
            onReview(final && !err ? { ...review, step: "recipient" } : null);
          }}>{err ? "Edit transfer" : "Back"}</button>
          {!final ? (
            <button type="button" className="pill pill-lg pill-ink" onClick={() => onReview({ ...review, step: "transfer" })}>Confirm recipient</button>
          ) : busy ? (
            <button type="button" className="pill pill-lg pill-ink" disabled aria-busy="true"><span className="spin" aria-hidden />Sending</button>
          ) : !err && <HoldButton label={"Hold to send " + transferDollars(price.amount6)} onDone={send} />}
        </div>
      </>
    );
  }

  const problem = !recipient ? "Select a recipient" : kind === "address" ? "Choose the recipient again"
    : !value ? "Enter an amount" : blocked ?? (!quote || !wallet ? "Checking fees" : null);
  const focusField = () => requestAnimationFrame(() => form.current?.querySelector("input")?.focus());
  return (
    <>
      <div ref={form} className="chance-send-fields">
        {recipient ? (
          <div className="field">
            <span className="field-label">To</span>
            <div className="send-person send-picked">
              <Person person={recipient} />
              <button type="button" className="max" onClick={() => { setRecipient(null); focusField(); }}>Change</button>
            </div>
          </div>
        ) : <RecipientSearch text={text} onText={setText} select={(p) => { setRecipient(p); focusField(); }} />}
        <AmountField value={amount} onChange={setAmount} available6={balance6} max6={quote?.max6 ? BigInt(quote.max6) : null} />
      </div>
      {quote && value && <Totals quote={quote} />}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="pill pill-ink pill-lg pill-full" disabled={!!problem} onClick={() => {
          if (!problem && recipient && quote && wallet) onReview({ step: "recipient", recipient, wallet, quote });
        }}>{problem ?? "Review transfer"}</button>
      </div>
    </>
  );
}
