import React, { useState } from "react";
import { View } from "react-native";
import { useParty } from "../application/party/context";
import { powerupInfo, type Powerup } from "../domain/game/engine";
import type { MatchSnapshot } from "../domain/multiplayer/types";
import { playPowerup } from "../infrastructure/multiplayer/service";
import { partyError } from "../infrastructure/party/service";
import { Body, Button } from "./ui/components";

// Drop <MatchPowerups match={match} /> under the players row on the real match screen.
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
  if (phase !== "submission" && phase !== "review") return null;
  if (info.inventory.length === 0 && info.active.length === 0) return null;

  const active: string[] = info.active;
  const maxLives = party?.lives ?? 3;
  const inventory = Array.from(new Set(info.inventory));

  // Mirrors the server's rules so invalid taps are disabled up front.
  const blocked = (pu: Powerup) =>
    (phase === "review" && (pu === "extraTime" || pu === "skipRound")) ||
    (pu === "skipRound" && (me.submitted || !!me.skipped)) ||
    (pu === "shield" && active.includes("shield")) ||
    (pu === "extraLife" && me.lives >= maxLives);

  return (
    <View style={{ gap: 8 }}>
      {active.includes("shield") && <Body>Shield active this round.</Body>}
      {active.includes("skipRound") && <Body>Sitting out this round.</Body>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {inventory.map((pu) => {
          const count = info.inventory.filter((x) => x === pu).length;
          return (
            <Button
              key={pu}
              secondary
              title={`${powerupInfo[pu].label}${count > 1 ? ` ×${count}` : ""}`}
              loading={busy === pu}
              disabled={busy !== null || blocked(pu)}
              onPress={() => void play(pu)}
            />
          );
        })}
      </View>
      {!!error && <Body>{error}</Body>}
    </View>
  );
}