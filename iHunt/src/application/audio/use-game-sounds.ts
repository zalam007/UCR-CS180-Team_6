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
  const resultPlayed = useRef<string | null>(null);
  const damagePlayed = useRef<string | null>(null);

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

  useEffect(() => {
    const result = round.results?.find(
      (player) => player.user_id === userId
    );

    if (
      result &&
      result.life_lost > 0 &&
      damagePlayed.current !== round.id
    ) {
      damagePlayed.current = round.id;

      if (match.status === "active") {
        void playEffect("damage");
      }
    }
  }, [
    round.results,
    round.id,
    userId,
    match.status,
    playEffect,
  ]);

  useEffect(() => {
    if (
      match.status !== "finished" ||
      !me ||
      me.forfeited ||
      !userId ||
      resultPlayed.current === match.id ||
      !match.outcome
    ) {
      return;
    }

    resultPlayed.current = match.id;

    if (
      match.outcome === "draw" ||
      match.outcome === "abandoned"
    ) {
      return;
    }

    if (match.winners.includes(userId)) {
      void playEffect("victory");
    } else {
      void playEffect("defeat");
    }
  }, [
    match.id,
    match.status,
    match.outcome,
    match.winners,
    me,
    userId,
    playEffect,
  ]);
}
