import { decode } from "base64-arraybuffer";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as Crypto from "expo-crypto";
import type { ImagePickerAsset } from "expo-image-picker";
import { partyClient, partyRpc, type Party } from "../party/service";
import type { Powerup } from "../../domain/game/engine";

export function playPowerup(roundId: string, powerup: Powerup): Promise<Party> {
  return partyRpc<Party>("game_use_powerup", {
    p_round_id: roundId,
    p_powerup: powerup,
  });
}

const mediaFunction =
  process.env.EXPO_PUBLIC_SUPABASE_MEDIA_FUNCTION || "game-media";

export type PreparedPhoto = {
  uri: string;
  base64: string;
  bytes: number;
};

export type UploadTicket = {
  id: string;
  object_path: string;
  request: string;
};

export async function preparePhoto(
  asset: ImagePickerAsset,
): Promise<PreparedPhoto> {
  const ratio = Math.min(1, 1280 / Math.max(asset.width, asset.height));

  const context = ImageManipulator.manipulate(asset.uri, {
    maxWidth: 1280,
    maxHeight: 1280,
  });

  context.resize({
    width: Math.max(1, Math.round(asset.width * ratio)),
    height: Math.max(1, Math.round(asset.height * ratio)),
  });

  const image = await context.renderAsync();

  const result = await image.saveAsync({
    format: SaveFormat.JPEG,
    compress: 0.65,
    base64: true,
  });

  context.release();
  image.release();

  if (!result.base64) {
    throw new Error("Could not prepare this photo. Choose another image.");
  }

  const bytes = decode(result.base64).byteLength;

  if (bytes > 1048576) {
    throw new Error("This photo is still over 1 MB. Choose a smaller image.");
  }

  return {
    uri: result.uri,
    base64: result.base64,
    bytes,
  };
}

export async function mediaCall<T>(
  body: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await partyClient().functions.invoke(mediaFunction, {
    body,
    timeout: 25000,
  });

  if (error) {
    // React Native's response implementation can differ from the global
    // Response class, so inspect the response rather than relying on instanceof.
    const response = error.context;
    if (response && typeof response.json === "function") {
      const payload = await response.json().catch(() => null);
      const message = typeof payload?.error === "string" ? payload.error :
        typeof payload?.message === "string" ? payload.message : null;
      if (message) throw new Error(message);
      if (response.status === 404) throw new Error("Photo service not found. Check the deployed function name.");
      if (response.status === 401 || response.status === 403) throw new Error("Photo service authorization failed. Reconnect and try again.");
      if (typeof response.status === "number") throw new Error(`Photo service error (${response.status}). Please retry.`);
    }
    if (error.name === "FunctionsFetchError") {
      if (error.context?.name === "AbortError") throw new Error("Photo service timed out. Check your connection and retry.");
      throw new Error("Could not reach the photo service. Check your phone's internet connection and retry.");
    }
    throw new Error("Photo service unavailable. Check the deployed photo Edge Function and retry.");
  }

  if (data?.error) {
    throw new Error(data.error);
  }

  return data as T;
}

export async function reservePhoto(
  roundId: string,
): Promise<UploadTicket> {
  const request = Crypto.randomUUID();

  const ticket = await partyRpc<{
    id: string;
    object_path: string;
  }>("game_reserve_upload", {
    p_round_id: roundId,
    p_request_id: request,
  });

  return {
    ...ticket,
    request,
  };
}

export type PhotoUploadStage =
  | "uploading"
  | "validating"
  | "finalizing";

export async function submitPhoto(
  roundId: string,
  photo: PreparedPhoto,
  ticket: UploadTicket,
  onStage?: (stage: PhotoUploadStage) => void,
): Promise<Party> {
  // Stage 1: Upload to Supabase Storage
  onStage?.("uploading");

  const uploaded = await partyClient()
    .storage.from("game-photos")
    .upload(ticket.object_path, decode(photo.base64), {
      contentType: "image/jpeg",
      upsert: false,
    });

  // Allow retries when the photo already exists.
  if (
    uploaded.error &&
    !/already exists|duplicate/i.test(uploaded.error.message)
  ) {
    throw uploaded.error;
  }

  // Stage 2: Validate the photo
  onStage?.("validating");

  await mediaCall({
    action: "validate",
    upload_id: ticket.id,
  });

  // Stage 3: Finalize submission
  onStage?.("finalizing");

  return await partyRpc<Party>("game_submit", {
    p_round_id: roundId,
    p_upload_id: ticket.id,
    p_request_id: ticket.request,
  });
}
