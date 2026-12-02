import AsyncStorage from "@react-native-async-storage/async-storage";

const STORAGE_KEY = "ihunt.audio.preferences.v1";

export type AudioPreferences = {
  musicEnabled: boolean;
  volume: number;
  effectsEnabled: boolean;
  effectsVolume: number;
};

function validVolume(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : fallback;
}

export async function loadAudioPreferences():
  Promise<AudioPreferences | null> {
  const raw = await AsyncStorage.getItem(STORAGE_KEY);

  if (!raw) return null;

  const saved = JSON.parse(raw);
  if (!saved || typeof saved !== "object") return null;

  return {
    musicEnabled: typeof saved.musicEnabled === "boolean"
      ? saved.musicEnabled : true,
    volume: validVolume(saved.volume, 0.3),
    effectsEnabled: typeof saved.effectsEnabled === "boolean"
      ? saved.effectsEnabled : true,
    effectsVolume: validVolume(saved.effectsVolume, 0.7),
  };
}

export async function saveAudioPreferences(
  preferences: AudioPreferences
) {
  await AsyncStorage.setItem(
    STORAGE_KEY,
    JSON.stringify(preferences)
  );
}
