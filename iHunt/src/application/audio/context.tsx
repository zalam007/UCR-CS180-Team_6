import {
  loadAudioPreferences,
  saveAudioPreferences,
} from "../../infrastructure/audio/preferences";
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
  setPlayback,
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
  toggleMusic: () => void;
  effectsEnabled: boolean;
  effectsVolume: number;
  toggleEffects: () => void;
  setEffectsVolume: (volume: number) => void;
  playEffect: (effect: SoundEffect) => Promise<void>;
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

  const [preferencesLoaded, setPreferencesLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;

    loadAudioPreferences()
      .then((saved) => {
        if (cancelled || !saved) return;

        setMusicEnabled(saved.musicEnabled);
        setVolumeState(saved.volume);
        setEffectsEnabled(saved.effectsEnabled);
        setEffectsVolumeState(saved.effectsVolume);
      })
      .catch((error) => {
        console.warn("Could not load audio preferences", error);
      })
      .finally(() => {
        if (!cancelled) setPreferencesLoaded(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!preferencesLoaded) return;

    saveAudioPreferences({
      musicEnabled,
      volume,
      effectsEnabled,
      effectsVolume,
    }).catch((error) => {
      console.warn("Could not save audio preferences", error);
    });
  }, [
    preferencesLoaded,
    musicEnabled,
    volume,
    effectsEnabled,
    effectsVolume,
  ]);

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
      preferencesLoaded && musicEnabled
    );
  }, [preferencesLoaded, musicEnabled, mode, home, album, hunt]);

  useEffect(() => {
    const players = [
      click,
      countdown,
      damage,
      defeat,
      submit,
      victory,
    ];

    for (const player of players) {
      configurePlayer(
        player,
        false,
        effectsEnabled ? effectsVolume : 0
      );

      if (!effectsEnabled) {
        setPlayback(player, false);
      }
    }
  }, [
    effectsEnabled,
    effectsVolume,
    click,
    countdown,
    damage,
    defeat,
    submit,
    victory,
  ]);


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
        toggleMusic,
        effectsEnabled,
        effectsVolume,
        toggleEffects,
        setEffectsVolume,
        playEffect,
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
