import type { Mode, Difficulty } from "../../domain/game/engine";
import { supabase } from "../supabase/client";
import type { MatchSnapshot } from "../../domain/multiplayer/types";

export type PartyMember = {
  user_id: string;
  display_name: string;
  ready: boolean;
  joined_at: string;
};
export type Party = {
  id: string;
  code: string;
  host_id: string;
  mode: Mode;
  status: "lobby" | "playing" | "finished" | "closed";
  match?: MatchSnapshot | null;
  received_at?: number;
  timer: number;
  review_seconds: number;
  lives: number;
  rounds: number;
  powerups: boolean;
  difficulty: Difficulty;
  revision: number;
  expires_at: string;
  members: PartyMember[];
};

export function partyClient() {
  if (!supabase) {
    throw new Error(
      "Party rooms are not configured. Add the Supabase URL and publishable key, then restart Expo.",
    );
  }
  return supabase;
}

export function partyError(error: unknown): string {
  const detail =
    error && typeof error === "object" && "message" in error
      ? String(error.message)
      : "Could not reach the room. Please retry.";
  if (
    /PGRST202|(?:party_|game_).*schema cache|Could not find the function/i.test(
      detail,
    )
  ) {
    return "The database setup is incomplete. Apply the required Supabase migration, then retry.";
  }
  if (/anonymous.*disabled/i.test(detail)) {
    return "Enable anonymous sign-ins in Supabase Authentication, then retry.";
  }
  return detail;
}

export async function partyRpc<T>(
  name: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const { data, error } = await partyClient()
      .rpc(name, args)
      .abortSignal(controller.signal);
    if (error) throw new Error(partyError(error));
    return data as T;
  } finally {
    clearTimeout(timeout);
  }
}

// Share startup across callers so mounting screens cannot create duplicate guests.
let guestRequest: Promise<string> | undefined;
export function ensureGuest(): Promise<string> {
  if (guestRequest) return guestRequest;
  guestRequest = (async () => {
    const client = partyClient();
    const existing = await client.auth.getSession();
    if (existing.error) throw existing.error;
    if (existing.data.session) {
      const user = existing.data.session.user;
      if (!user.is_anonymous) return user.id;
      // A still-valid local JWT can outlive a deleted anonymous Auth user.
      const verified = await client.auth.getUser();
      if (!verified.error && verified.data.user) return verified.data.user.id;
      if (verified.error?.code !== "user_not_found" && verified.error?.code !== "session_not_found") {
        throw verified.error ?? new Error("Could not verify your guest session.");
      }
      const { error: signOutError } = await client.auth.signOut({ scope: "local" });
      if (signOutError) throw signOutError;
    }
    const { data, error } = await client.auth.signInAnonymously();
    if (error) throw new Error(partyError(error));
    if (!data.user)
      throw new Error("Could not create a guest identity. Please retry.");
    return data.user.id;
  })().finally(() => {
    guestRequest = undefined;
  });
  return guestRequest;
}
