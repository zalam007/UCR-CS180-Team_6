import {
  useAudioPlayer,
  setAudioModeAsync,
} from "expo-audio";
import { musicAssets, effectAssets } from "./assets";

export function useMusicPlayers() {
  const home = useAudioPlayer(musicAssets.home);
  const album = useAudioPlayer(musicAssets.album);
  const hunt = useAudioPlayer(musicAssets.hunt);

  return { home, album, hunt };
}

export function useEffectPlayers() {
  const click = useAudioPlayer(effectAssets.click);
  const countdown = useAudioPlayer(effectAssets.countdown);
  const damage = useAudioPlayer(effectAssets.damage);
  const defeat = useAudioPlayer(effectAssets.defeat);
  const submit = useAudioPlayer(effectAssets.submit);
  const victory = useAudioPlayer(effectAssets.victory);

  return {
    click,
    countdown,
    damage,
    defeat,
    submit,
    victory,
  };
}

export async function configureAudio() {
  await setAudioModeAsync({
    playsInSilentMode: true,
  });
}

type Player = ReturnType<typeof useAudioPlayer>;

export function configurePlayer(
  player: Player,
  loop: boolean,
  volume: number
) {
  player.loop = loop;
  player.volume = volume;
}

export function setPlayback(
  player: Player,
  shouldPlay: boolean
) {
  if (shouldPlay && !player.playing) {
    player.play();
  } else if (!shouldPlay && player.playing) {
    player.pause();
  }
}

export async function replaySound(
  player: Player,
  volume: number
) {
  player.volume = volume;
  player.loop = false;
  player.pause();
  await player.seekTo(0);
  player.play();
}
