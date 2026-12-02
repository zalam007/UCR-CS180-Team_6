import { useCallback } from "react";
import { useFocusEffect } from "expo-router";
import { useGameAudio, type MusicMode } from "./context";
import type { Mode } from "../../domain/game/engine";

export function getMusicMode(mode?: Mode): MusicMode {
  switch (mode) {
    case "album":
      return "album";
    case "live":
      return "hunt";
    case "battle":
      return "home";
    default:
      return "home";
  }
}

export function useGameMusic(mode?: Mode) {
  const { setMode } = useGameAudio();

  useFocusEffect(
    useCallback(() => {
      setMode(getMusicMode(mode));
    }, [mode, setMode])
  );
}
