import React, {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";
import { useAudioPlayer, setAudioModeAsync } from "expo-audio";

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
  const homePlayer = useAudioPlayer(
    require("../../../assets/audio/home.mp3")
  );
  const albumPlayer = useAudioPlayer(
    require("../../../assets/audio/album.mp3")
  );
  const huntPlayer = useAudioPlayer(
    require("../../../assets/audio/hunt.mp3")
  );

  const [musicEnabled, setMusicEnabled] = useState(true);
  const [volume, setVolumeState] = useState(0.3);
  const [mode, setMode] = useState<MusicMode>("home");

  useEffect(() => {
    setAudioModeAsync({
      playsInSilentMode: true,
    }).catch(console.warn);
  }, []);

  // Configure all three tracks to loop.
  useEffect(() => {
    homePlayer.loop = true;
    albumPlayer.loop = true;
    huntPlayer.loop = true;
  }, [homePlayer, albumPlayer, huntPlayer]);

  // Changing volume should not restart playback.
  useEffect(() => {
    homePlayer.volume = volume;
    albumPlayer.volume = volume;
    huntPlayer.volume = volume;
  }, [volume, homePlayer, albumPlayer, huntPlayer]);

  // Only start or stop audio when the selected track or mute changes.
  useEffect(() => {
    const players = {
      home: homePlayer,
      album: albumPlayer,
      hunt: huntPlayer,
    };

    for (const [name, player] of Object.entries(players)) {
      const shouldPlay = musicEnabled && name === mode;

      if (shouldPlay && !player.playing) {
        player.play();
      } else if (!shouldPlay && player.playing) {
        player.pause();
      }
    }
  }, [
    musicEnabled,
    mode,
    homePlayer,
    albumPlayer,
    huntPlayer,
  ]);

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
