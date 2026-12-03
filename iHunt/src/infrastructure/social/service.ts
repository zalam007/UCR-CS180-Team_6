import { partyError, partyRpc } from "../party/service";
import { supabase } from "../supabase/client";

export type SocialProfile = {
  user_id: string;
  username: string;
  display_name: string;
};

export type FriendSearchResult = SocialProfile & {
  relationship: "friends" | "outgoing" | "incoming" | "none";
};

export type FriendRequest = SocialProfile & {
  id: string;
  created_at: string;
};

export type FriendSnapshot = {
  friends: SocialProfile[];
  incoming: FriendRequest[];
  outgoing: FriendRequest[];
};

export type PartyInvite = {
  id: string;
  room_id: string;
  room_code: string;
  mode: "album" | "live" | "battle";
  inviter_id: string;
  inviter_username: string;
  inviter_name: string;
  player_count: number;
  created_at: string;
  expires_at: string;
};

export function socialConfigured() {
  return Boolean(supabase);
}

export function socialError(error: unknown) {
  return partyError(error);
}

export function ensureProfile(displayName: string, username?: string) {
  return partyRpc<SocialProfile>("profile_ensure", {
    p_username: username?.trim().replace(/^@/, "").toLowerCase() || null,
    p_display_name: displayName.trim(),
  });
}

export function searchPeople(query: string) {
  return partyRpc<FriendSearchResult[]>("profile_search", {
    p_query: query.trim(),
  });
}

export function loadFriends() {
  return partyRpc<FriendSnapshot>("friend_request_list");
}

export function sendFriendRequest(username: string) {
  return partyRpc<{ id: string; status: "pending" }>("friend_request_create", {
    p_username: username.trim().replace(/^@/, "").toLowerCase(),
  });
}

export function respondToFriendRequest(requestId: string, accept: boolean) {
  return partyRpc<void>("friend_request_respond", {
    p_request_id: requestId,
    p_accept: accept,
  });
}

export function removeFriend(userId: string) {
  return partyRpc<void>("friend_remove", { p_user_id: userId });
}

export function inviteFriend(roomId: string, username: string) {
  return partyRpc<{ id: string; status: "pending" }>("party_invite_create", {
    p_room_id: roomId,
    p_username: username.trim().replace(/^@/, "").toLowerCase(),
  });
}

export function loadPartyInvites() {
  return partyRpc<PartyInvite[]>("party_invites_current");
}

export function respondToPartyInvite(
  inviteId: string,
  accept: boolean,
  displayName: string,
) {
  return partyRpc<string | null>("party_invite_respond", {
    p_invite_id: inviteId,
    p_accept: accept,
    p_name: displayName.trim(),
  });
}
