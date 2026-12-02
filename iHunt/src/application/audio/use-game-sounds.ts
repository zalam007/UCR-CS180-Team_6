import { useEffect, useRef } from "react";
import { useGameAudio } from "./context";
import type { MatchSnapshot } from "../../domain/multiplayer/types";

export function useGameSounds(
  match: MatchSnapshot,
  userId: string | null | undefined,
  seconds: number
) {
  const { playEffect } = useGameAudio();

  const countdownPlayed = useRef<string | null>(null);

  const round = match.round;
  const me = match.players.find(
    (player) => player.user_id === userId
  );

  const eligible =
    !!me &&
    !me.forfeited &&
    (match.mode === "battle" || me.lives > 0);

  useEffect(() => {
    if (
      match.status === "active" &&
      eligible &&
      !me?.submitted &&
      round.phase === "submission" &&
      seconds > 0 &&
      seconds <= 5 &&
      countdownPlayed.current !== round.id
    ) {
      countdownPlayed.current = round.id;
      void playEffect("countdown");
    }
  }, [
    match.status,
    eligible,
    me?.submitted,
    round.phase,
    round.id,
    seconds,
    playEffect,
  ]);
}
