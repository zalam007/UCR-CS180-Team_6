import React, {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";
import {
  useMusicPlayers,
  configureAudio,
  configurePlayer,
  manageMusicPlayback,
} from "../../infrastructure/audio/player";

export type MusicMode = "home" | "album" | "hunt";

type AudioContextValue = {
  musicEnabled: boolean;
  volume: number;
  mode: MusicMode;
  setMode: (mode: MusicMode) => void;
  setVolume: (volume: number) => void;
  toggleMusic: () => void;
};

const AudioContext = createContext<AudioContextValue | null>(null);

export function AudioProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { home, album, hunt } = useMusicPlayers();

  const [musicEnabled, setMusicEnabled] = useState(true);
  const [volume, setVolumeState] = useState(0.3);
  const [mode, setMode] = useState<MusicMode>("home");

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

  function toggleMusic() {
    setMusicEnabled((current) => !current);
  }

  function setVolume(nextVolume: number) {
    setVolumeState(Math.max(0, Math.min(1, nextVolume)));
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
