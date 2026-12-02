import {
  partyClient,
  partyError,
  partyRpc,
} from "../party/service";

export const CHAT_MAX_LENGTH = 200;

export type ChatMessage = {
  id: string;
  room_id: string;
  match_id: string;
  user_id: string;
  display_name: string;
  body: string;
  created_at: string;
};

export async function loadChatMessages(
  matchId: string,
): Promise<ChatMessage[]> {
  const { data, error } = await partyClient()
    .from("game_chat_messages")
    .select("id,room_id,match_id,user_id,display_name,body,created_at")
    .eq("match_id", matchId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(50);

  if (error) throw new Error(partyError(error));
  return (data ?? []) as ChatMessage[];
}

export async function sendChatMessage(
  roomId: string,
  matchId: string,
  body: string,
): Promise<ChatMessage> {
  const message = body.trim();
  if (!message) throw new Error("Enter a message first.");
  if (message.length > CHAT_MAX_LENGTH) {
    throw new Error(`Messages must be ${CHAT_MAX_LENGTH} characters or less.`);
  }

  return partyRpc<ChatMessage>("game_chat_send", {
    p_room_id: roomId,
    p_match_id: matchId,
    p_body: message,
  });
}

export function subscribeToChat(
  matchId: string,
  onMessage: (message: ChatMessage) => void,
  onError?: (error: Error) => void,
) {
  const channel = partyClient()
    .channel(`game-chat:${matchId}`)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "game_chat_messages",
        filter: `match_id=eq.${matchId}`,
      },
      (payload) => onMessage(payload.new as unknown as ChatMessage),
    )
    .subscribe((status) => {
      if (
        status === "CHANNEL_ERROR" ||
        status === "TIMED_OUT" ||
        status === "CLOSED"
      ) {
        onError?.(new Error("Chat connection was lost. Please retry."));
      }
    });

  return () => {
    void partyClient().removeChannel(channel);
  };
}
