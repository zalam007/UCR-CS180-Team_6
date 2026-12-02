import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import {
  useMusicPlayers,
  useEffectPlayers,
  configureAudio,
  configurePlayer,
  replaySound,
  manageMusicPlayback,
} from "../../infrastructure/audio/player";

export type MusicMode = "home" | "album" | "hunt";

export type SoundEffect =
  | "click"
  | "countdown"
  | "damage"
  | "defeat"
  | "submit"
  | "victory";

type AudioContextValue = {
  musicEnabled: boolean;
  volume: number;
  mode: MusicMode;
  setMode: (mode: MusicMode) => void;
  setVolume: (volume: number) => void;
  effectsEnabled: boolean;
  effectsVolume: number;
  toggleEffects: () => void;
  setEffectsVolume: (volume: number) => void;
  playEffect: (effect: SoundEffect) => Promise<void>;
  toggleMusic: () => void;
};

const AudioContext = createContext<AudioContextValue | null>(null);

export function AudioProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { home, album, hunt } = useMusicPlayers();

  const {
    click,
    countdown,
    damage,
    defeat,
    submit,
    victory,
  } = useEffectPlayers();

  const [musicEnabled, setMusicEnabled] = useState(true);
  const [volume, setVolumeState] = useState(0.3);
  const [mode, setMode] = useState<MusicMode>("home");

  const [effectsEnabled, setEffectsEnabled] = useState(true);
  const [effectsVolume, setEffectsVolumeState] = useState(0.7);

  useEffect(() => {
    configureAudio().catch(console.warn);
  }, []);

  useEffect(() => {
    configurePlayer(home, true, volume);
    configurePlayer(album, true, volume);
    configurePlayer(hunt, true, volume);
  }, [home, album, hunt, volume]);

  useEffect(() => {
    return manageMusicPlayback(
      { home, album, hunt },
      mode,
      musicEnabled
    );
  }, [musicEnabled, mode, home, album, hunt]);

  const playEffect = useCallback(
    async (effect: SoundEffect) => {
      if (!effectsEnabled || effectsVolume === 0) return;

      const players = {
        click,
        countdown,
        damage,
        defeat,
        submit,
        victory,
      };

      try {
        await replaySound(players[effect], effectsVolume);
      } catch (error) {
        console.warn("Sound effect playback failed:", effect, error);
      }
    },
    [
      effectsEnabled,
      effectsVolume,
      click,
      countdown,
      damage,
      defeat,
      submit,
      victory,
    ]
  );

  function toggleMusic() {
    setMusicEnabled((current) => !current);
  }

  function toggleEffects() {
    setEffectsEnabled((current) => !current);
  }

  function setVolume(nextVolume: number) {
    setVolumeState(Math.max(0, Math.min(1, nextVolume)));
  }

  function setEffectsVolume(nextVolume: number) {
    setEffectsVolumeState(Math.max(0, Math.min(1, nextVolume)));
  }

  return (
    <AudioContext.Provider
      value={{
        musicEnabled,
        volume,
        mode,
        setMode,
        setVolume,
        effectsEnabled,
        effectsVolume,
        toggleEffects,
        setEffectsVolume,
        playEffect,
        toggleMusic,
      }}
    >
      {children}
    </AudioContext.Provider>
  );
}

export function useGameAudio() {
  const context = useContext(AudioContext);

  if (!context) {
    throw new Error(
      "useGameAudio must be used inside AudioProvider"
    );
  }

  return context;
}
