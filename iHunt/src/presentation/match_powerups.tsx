import React, { useState } from "react";
import { useParty } from "../application/party/context";
import type { Powerup } from "../domain/game/engine";
import type { MatchSnapshot } from "../domain/multiplayer/types";
import { playPowerup } from "../infrastructure/multiplayer/service";
import { partyError } from "../infrastructure/party/service";
import { PowerupTray } from "./powerups-ui";

// Your powerups on the real match screen. Render <MatchPowerups match={match} /> under the timer card.
export function MatchPowerups({ match }: { match: MatchSnapshot }) {
  const { party, userId, apply } = useParty();
  const [busy, setBusy] = useState<Powerup | null>(null);
  const [error, setError] = useState("");

  const info = match.powerups;
  const me = match.players.find((p) => p.user_id === userId);
  const phase = match.round.phase;
  const battle = match.mode === "battle";

  async function play(powerup: Powerup) {
    setBusy(powerup);
    setError("");
    try {
      apply(await playPowerup(match.round.id, powerup));
    } catch (e) {
      setError(partyError(e));
    } finally {
      setBusy(null);
    }
  }

  if (!info?.enabled || !me || me.forfeited || (!battle && me.lives <= 0))
    return null;
  if (match.status !== "active") return null;

  const active: string[] = info.active;
  const maxLives = party?.lives ?? 3;

  // Mirrors the server's rules so a powerup that can't be used says why instead of failing.
  const unavailable = (pu: Powerup): string | null => {
    if (phase !== "submission" && phase !== "review")
      return "Use it during a round";
    if ((pu === "extraTime" || pu === "skipRound") && phase !== "submission")
      return "Only while the hunt is on";
    if (pu === "skipRound" && me.submitted) return "You already submitted";
    if (pu === "skipRound" && me.skipped) return "Already skipping";
    if (pu === "shield" && active.includes("shield")) return "Already active";
    if (pu === "extraLife" && me.lives >= maxLives)
      return "Already at full lives";
    return null;
  };

  return (
    <PowerupTray
      inventory={info.inventory}
      active={active}
      unavailable={unavailable}
      onUse={(pu) => void play(pu)}
      busy={busy}
      error={error}
    />
  );
}