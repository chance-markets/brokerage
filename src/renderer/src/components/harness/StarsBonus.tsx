"use client";

import Link from "next/link";
import { useState } from "react";
import { IconBack } from "@/components/kit/house-icons";
import { ScreenSwap } from "@/components/kit/motion";
import { useMovesUI } from "@/components/moves/MovesUI";
import { useBunker } from "@/components/providers/BunkerProvider";
import { starCount, usd, type CreditsView } from "@/lib/harness";
import { StarPacks, Stars, TopUp, useCredits } from "./Credits";
import { GiftArt } from "./StarsOffer";

function ChoosePack({ credits }: { credits: CreditsView }) {
  const { balance6 } = useBunker();
  const ui = useMovesUI();
  const { packs } = credits;
  const [picked, setPicked] = useState(1);
  const [review, setReview] = useState<CreditsView["packs"][number]>();
  const pack = packs[picked] ?? packs[0];
  const short = balance6 != null && balance6 < BigInt(pack.usd * 1e6);
  const total = pack.stars + (pack.bonusStars ?? 0);
  const close = () => setReview(undefined);
  return (
    <>
      <h1 className="bonus-hero" aria-label={`Stars bonus · ${credits.firstTopUpBonusPct}% extra on your first top-up`}>
        <GiftArt hero percent={credits.firstTopUpBonusPct!} />
      </h1>
      <fieldset className="bonus-options">
        <legend>Choose a pack</legend>
        <StarPacks packs={packs} selected={pack} pick={setPicked} />
      </fieldset>
      <div className="bonus-total" aria-live="polite">
        <span>You get</span>
        <ScreenSwap key={total}><strong>{starCount(total)} Stars</strong></ScreenSwap>
      </div>
      <div className="bonus-payment">
        <span>{balance6 == null ? "From your balance" : `Balance · ${usd(Number(balance6) / 1e6)}`}</span>
        <span>{usd(pack.usd)}</span>
      </div>
      {short ? (
        <button type="button" className="pill pill-ink pill-lg" onClick={() => ui.open({ kind: "deposit" })}>Deposit to buy Stars</button>
      ) : (
        <button type="button" className="pill pill-ink pill-lg" onClick={() => setReview(pack)}>Continue with {usd(pack.usd)}</button>
      )}
      <p className="bonus-note">Bonus Stars work with any model. Only the amount you pay counts toward lifetime VIP.</p>
      <TopUp open={!!review} credits={credits} review={review} onClose={close} onDone={close} />
    </>
  );
}

/** A bookmarked offer is checked against the current account, including purchases from a different device. */
export function StarsBonus() {
  const { credits, failed, reload } = useCredits();
  const pending = credits?.payingStars;
  const stage = !credits ? "loading" : pending != null ? "paying" : credits.firstTopUpBonusPct && credits.packs.length ? "offer" : "used";
  return (
    <div className="bonus-page">
      <header>
        <Link href="/agents/plans"><IconBack size={18} />Plans and usage</Link>
        {credits && <span><Stars n={credits.stars} /> left</span>}
      </header>
      <ScreenSwap key={stage}>
        {stage === "loading" ? (
          <div className="pane-wait" role="status">{failed ? <>
            <p className="t-line">Couldn’t load your Stars.</p>
            <button type="button" className="pill pill-ink" onClick={() => void reload()}>Try again</button>
          </> : <span className="spin" aria-label="Loading Stars" />}</div>
        ) : stage === "offer" && credits ? <ChoosePack credits={credits} /> : (
          <div className="bonus-done" role="status">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/puffs/scout-gift.webp" alt="" width={156} height={156} />
            <h1>{pending != null ? `${starCount(pending)} Stars on the way` : "You’ve already topped up"}</h1>
            <p>{pending != null ? "Your Stars will arrive as soon as the payment clears." : "The Stars bonus is available once, on your first top-up."}</p>
            <Link href="/agents/plans" className="pill pill-ink">View my Stars</Link>
          </div>
        )}
      </ScreenSwap>
    </div>
  );
}
