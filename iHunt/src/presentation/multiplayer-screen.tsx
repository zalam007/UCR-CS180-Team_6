import { useGameMusic } from "../application/audio/use-game-music";
import { useGameSounds } from "../application/audio/use-game-sounds";
import { useGameAudio } from "../application/audio/context";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Redirect, router } from "expo-router";
import * as Picker from "expo-image-picker";
import { MatchPowerups } from "./match_powerups";
import {
  Body,
  Button,
  Card,
  Icon,
  Label,
  Title,
  s,
} from "./ui/components";
import { C, F } from "./ui/theme";
import { useParty } from "../application/party/context";
import { partyError, partyRpc, type Party } from "../infrastructure/party/service";
import { modeNames } from "./party-components";
import {
  mediaCall,
  preparePhoto,
  type PreparedPhoto,
  type UploadTicket,
} from "../infrastructure/multiplayer/service";

import { submitGamePhoto } from "../application/multiplayer/photo-submission";
import type { MatchSnapshot } from "../domain/multiplayer/types";
import {
  CHAT_MAX_LENGTH,
  loadChatMessages,
  sendChatMessage,
  subscribeToChat,
  type ChatMessage,
} from "../infrastructure/chat/service";

const home = () =>
  router.replace({ pathname: "/[page]", params: { page: "home" } });
const lobby = () =>
  router.replace({ pathname: "/[page]", params: { page: "party" } });

export default function MultiplayerScreen() {
  const { party, error, connection, retry } = useParty();
  useGameMusic(party?.match?.mode);
  if (party?.status === "lobby" && !party.match) {
    return (
      <Redirect href={{ pathname: "/[page]", params: { page: "party" } }} />
    );
  }
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.cream }}>
      <ScrollView
        contentContainerStyle={{ padding: 24, paddingTop: 8, gap: 18 }}
        keyboardShouldPersistTaps="handled"
      >
        {party?.match ? (
          <MatchRound
            key={party.match.round.id}
            match={party.match}
            party={party}
          />
        ) : (
          <>
            <Title>
              {connection === "connecting"
                ? "Restoring your game…"
                : "Your party"}
            </Title>
            <Body>
              {error || "Create or return to a party room to start a match."}
            </Body>
            <Button title="Return to party" onPress={lobby} />
            <Button
              title="Retry connection"
              secondary
              onPress={() => void retry()}
            />
            <Button title="Back to home" secondary onPress={home} />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function MatchRound({ match, party }: { match: MatchSnapshot; party: Party }) {
  const { userId, apply, refresh, leave, connection } = useParty();
  const { playEffect } = useGameAudio();
  const round = match.round;
  const [now, setNow] = useState(Date.now);
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null);
  const ticket = useRef<UploadTicket | null>(null);
  const autoAttempt = useRef<string | null>(null);
  const [expandedPhoto, setExpandedPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [skipPending, setSkipPending] = useState(false);
  const [skipError, setSkipError] = useState("");
  const [uploadStage, setUploadStage] = useState<
    "reserving" | "uploading" | "validating" | "finalizing" | null
  >(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [mediaError, setMediaError] = useState("");
  const [mediaRetry, setMediaRetry] = useState(0);
  const [confirmation, setConfirmation] = useState<{
    title: string;
    text: string;
    action: () => Promise<unknown>;
  } | null>(null);
  const advancing = useRef({ pending: false, next: 0 });
  const offset = Date.parse(match.server_now) - (party.received_at ?? now);
  const seconds = Math.max(
    0,
    Math.ceil((Date.parse(round.deadline) - now - offset) / 1000),
  );
  const me = match.players.find((player) => player.user_id === userId);
  const eligible =
    !!me && !me.forfeited && (match.mode === "battle" || me.lives > 0);
  const finished = match.status !== "active";
  const winnerNames = match.winners.map((id) =>
    match.players.find((player) => player.user_id === id)?.display_name || "Explorer",
  ).join(" & ");
  const losesLifeDuringReview = (playerId: string) =>
    !finished && match.mode !== "battle" && round.phase === "review" &&
    round.entries.some((entry) => entry.author_id === playerId && entry.rejected && !entry.shielded) &&
    !(playerId === userId && match.powerups?.active.includes("shield")) &&
    !match.players.find((player) => player.user_id === playerId)?.forfeited;
  const renderLives = (playerId: string) => {
    const lives = match.players.find((player) => player.user_id === playerId)?.lives ?? 0;
    return losesLifeDuringReview(playerId) && lives > 0 ? (
      <Text accessibilityLabel={`${lives} lives reduced to ${lives - 1} lives`} style={{ color: C.error, fontFamily: F.bold }}>
        <Text style={{ textDecorationLine: "line-through" }}>{lives}</Text>
        {` → ${lives - 1} lives`}
      </Text>
    ) : `${lives} lives`;
  };
  useGameSounds(match, userId, seconds);

  const mediaExpired =
    !!match.media_expires_at &&
    now + offset >= Date.parse(match.media_expires_at);
  const host = party.host_id === userId;
  const entryKey = round.entries.map((entry) => entry.id).join(",");
  const reviewReady = round.phase === "review" && (round.review_eligible_count ?? 0) > 0 &&
    round.review_ready_count === round.review_eligible_count;

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (
      finished ||
      (seconds > 0 && !reviewReady) ||
      advancing.current.pending ||
      now < advancing.current.next
    )
      return;
    advancing.current.pending = true;
    advancing.current.next = now + 1500;
    void partyRpc<Party>("game_advance", {
      p_room_id: party.id,
      p_match_id: match.id,
      p_round_id: round.id,
    })
      .then((snapshot) => {
        apply(snapshot);
        setError("");
      })
      .catch((e) => {
        setError(partyError(e));
        advancing.current.next = Date.now() + 5000;
      })
      .finally(() => {
        advancing.current.pending = false;
      });
  }, [now, seconds, finished, party.id, match.id, round.id, apply, reviewReady]);

  useEffect(() => {
    if (!entryKey || mediaExpired) return;
    let cancelled = false;
    const load = async () => {
      try {
        const data = await mediaCall<{ photos: Record<string, string> }>({
          action: "urls",
          entry_ids: entryKey.split(","),
        });
        if (!cancelled) {
          setUrls(data.photos);
          setMediaError("");
        }
      } catch (e) {
        if (!cancelled) setMediaError(partyError(e));
      }
    };
    void load();
    const timer = setInterval(() => void load(), 45000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [entryKey, round.phase, mediaExpired, mediaRetry]);

  const act = useCallback(async (operation: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (e) {
      setError(partyError(e));
    } finally {
      setBusy(false);
    }
  }, []);
  async function choose(camera: boolean) {
    await act(async () => {
      if (Platform.OS !== "web") {
        const permission = camera
          ? await Picker.requestCameraPermissionsAsync()
          : await Picker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted)
          throw new Error(
            `Allow ${camera ? "camera" : "photo library"} access in your device settings.`,
          );
      }
      const result = camera
        ? await Picker.launchCameraAsync({
          mediaTypes: ["images"],
          quality: 1,
          exif: false,
        })
        : await Picker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          quality: 1,
          exif: false,
        });
      if (!result.canceled && result.assets[0]) {
        const prepared = await preparePhoto(result.assets[0]);
        ticket.current = null;
        autoAttempt.current = null;
        setPhoto(prepared);
      }
    });
  }
  const submit = useCallback(async () => {
    if (!photo || busy || seconds === 0) return;

    setUploadStage("reserving");

    try {
      await act(async () => {
        const result = await submitGamePhoto(
          round.id,
          photo,
          ticket.current,
          setUploadStage,
          (reservedTicket) => {
            ticket.current = reservedTicket;
          },
        );

        apply(result);
        void playEffect("submit");
        setPhoto(null);
        ticket.current = null;
      });
    } finally {
      setUploadStage(null);
    }
  }, [photo, busy, seconds, act, round.id, apply, playEffect]);
  useEffect(() => {
    if (round.phase !== "submission" || !photo || !eligible || me?.submitted || me?.skipped || busy || seconds > 8 || seconds <= 0 || autoAttempt.current === photo.uri) return;
    autoAttempt.current = photo.uri;
    void submit();
  }, [round.phase, photo, eligible, me?.submitted, me?.skipped, busy, seconds, submit]);
  const request = async (name: string, args: Record<string, unknown>) => {
    apply(await partyRpc<Party>(name, args));
  };
  async function skipReview() {
    if (skipPending || round.review_ready) return;
    setSkipPending(true);
    setSkipError("");
    try {
      const snapshot = await partyRpc<Party>("game_review_ready", { p_round_id: round.id });
      const updated = snapshot.match?.round;
      if (!updated || (updated.id === round.id && updated.phase === "review" && !updated.review_ready)) {
        throw new Error("The server did not confirm your skip vote. Please retry.");
      }
      apply(snapshot);
    } catch (reason) {
      const message = partyError(reason);
      setSkipError(message.includes("database setup is incomplete")
        ? "Skip review is not enabled on the game server yet."
        : message);
    } finally {
      setSkipPending(false);
    }
  }

  return (
    <>
      <View style={s.spread}>
        <Label>{modeNames[match.mode]}</Label>
        <Body>
          Round {match.round_number}
          {match.mode === "battle" ? `/${match.max_rounds}` : ""}
        </Body>
      </View>
      {!finished && (
        <Card style={{ backgroundColor: C.green }}>
          <Text style={{ color: C.cream, fontFamily: F.bold }}>
            {round.phase === "countdown"
              ? "GET READY"
              : round.phase.toUpperCase()}
          </Text>
          <Text
            accessibilityLabel="Seconds remaining"
            style={{ color: C.cream, fontFamily: F.title, fontSize: 44 }}
          >
            {seconds}
          </Text>
          <Text style={{ color: C.cream, fontFamily: F.title, fontSize: 23 }}>
            {round.prompt}
          </Text>
        </Card>
      )}
      {connection !== "live" && (
        <Body>
          Reconnecting to live updates. The server keeps your deadline.
        </Body>
      )}
      {!finished && <MatchPowerups match={match} />}
      {finished ? (
        <>
          <Title>
            <Text style={{ fontFamily: F.bold }}>
              {match.outcome === "draw"
                ? "It's a draw!"
                : match.outcome === "abandoned"
                  ? "Match abandoned"
                  : match.outcome === "shared"
                    ? `${winnerNames} are the winners!`
                    : `${winnerNames} is the winner!`}
            </Text>
          </Title>
        </>
      ) : (
        <>
          {round.phase === "countdown" && (
            <Body>
              Everyone gets the same prompt. Photo submission opens when the
              countdown ends.
            </Body>
          )}
          {round.phase === "submission" && (
            <>
              {(me?.skipped || me?.submitted || !eligible) && <Title small>
                {me?.skipped
                  ? "You're sitting this one out."
                  : me?.submitted
                    ? "You're locked in."
                    : "You're spectating."}
              </Title>}
              <Body>
                {
                  match.players.filter(
                    (player) => player.submitted && !player.forfeited,
                  ).length
                }{" "}
                photos submitted.
              </Body>
              {eligible && !me?.submitted && !me?.skipped && (
                <>
                  {photo && (
                    <>
                      <Image
                        source={{ uri: photo.uri }}
                        style={{ width: "100%", height: 230, borderRadius: 18 }}
                        resizeMode="contain"
                      />
                      <Body>
                        Prepared photo · {Math.ceil(photo.bytes / 1024)} KB
                      </Body>
                    </>
                  )}
                  {match.mode !== "live" && (
                    <Button
                      title={
                        photo ? "Choose a different photo" : "Choose photo"
                      }
                      secondary={!!photo}
                      disabled={busy || seconds === 0}
                      onPress={() => void choose(false)}
                    />
                  )}
                  {match.mode !== "album" && (
                    <Button
                      title={photo ? "Retake photo" : "Take photo"}
                      secondary={!!photo}
                      disabled={busy || seconds === 0}
                      onPress={() => void choose(true)}
                    />
                  )}
                  {photo && (
                    <>
                      <Button
                        title={
                          uploadStage === "reserving"
                            ? "Preparing upload..."
                            : uploadStage === "uploading"
                              ? "Uploading photo..."
                              : uploadStage === "validating"
                                ? "Validating photo..."
                                : uploadStage === "finalizing"
                                  ? "Finalizing submission..."
                                  : "Submit photo"
                        }
                        loading={busy}
                        disabled={busy || seconds === 0}
                        onPress={() => void submit()}
                      />
                      {uploadStage && (
                        <Body>
                          {uploadStage === "reserving"
                            ? "Preparing your photo submission..."
                            : uploadStage === "uploading"
                              ? "Uploading your photo to Supabase Storage..."
                              : uploadStage === "validating"
                                ? "Checking your uploaded photo..."
                                : "Saving your submission to the game..."}
                        </Body>
                      )}
                    </>
                  )}
                  <Body>
                    Selected photos are submitted automatically near the end of the timer. Uploads must finish before time runs out.
                  </Body>
                  {match.mode === "live" && Platform.OS === "web" && (
                    <Body>
                      Live Hunt requests camera capture. Browser capture
                      controls vary; fresh capture is not independently
                      verified.
                    </Body>
                  )}
                </>
              )}
              {me?.skipped && (
                <Body>
                  Skip Round used. You won’t lose a life this round, and you
                  can’t submit a photo.
                </Body>
              )}
            </>
          )}
          {round.phase === "voting" && (
            <>
              <Title small>Vote for your favorite</Title>
              <Body>
                {round.my_vote
                  ? "Your vote is locked in."
                  : "One vote. No self-votes. Authors are revealed with the results."}
              </Body>
            </>
          )}
          {round.phase === "summary" && <Title small>Round results</Title>}
        </>
      )}
      {round.entries.length > 0 && (
        <>
          {mediaExpired ? (
            <Body>
              These temporary photos have expired. Scores and results are kept.
            </Body>
          ) : (
            round.entries.map((entry, index) => (
              <Card key={entry.id}>
                <Label>
                  {entry.author_name || `Entry ${index + 1}`}
                  {entry.is_mine ? " · YOUR PHOTO" : ""}
                  {match.mode !== "battle" && entry.author_id && <>{" · "}{renderLives(entry.author_id)}</>}
                </Label>
                {urls[entry.id] ? (
                  <Pressable accessibilityRole="button" accessibilityLabel="Enlarge photo" onPress={() => setExpandedPhoto(urls[entry.id])}>
                    <Image source={{ uri: urls[entry.id] }} style={{ width: "100%", height: 240, borderRadius: 14 }} resizeMode="contain" />
                  </Pressable>
                ) : (
                  <Body>Photo unavailable or loading…</Body>
                )}
                {entry.rejected && (
                  <Body>
                    {entry.shielded || (entry.is_mine && match.powerups?.active.includes("shield"))
                      ? "Rejected — shield blocks the life loss."
                      : "Rejected — loses 1 life this round."}
                  </Body>
                )}
                {entry.review_status === "pending" && (
                  <Body>AI is checking this photo…</Body>
                )}
                {entry.review_status === "matches" && (
                  <Body>AI confirmed this photo matches.</Body>
                )}
                {entry.review_status === "uncertain" && (
                  <Body>AI could not decide. Photo stays accepted.</Body>
                )}
                {entry.review_status === "unavailable" && (
                  <Body>AI review unavailable. Photo stays accepted.</Body>
                )}
                {!!entry.review_reason && <Body>{entry.review_reason}</Body>}
                {!finished &&
                  round.phase === "review" &&
                  eligible &&
                  !entry.is_mine &&
                  !entry.rejected &&
                  !entry.review_status && (
                    <Button
                      title="Challenge photo"
                      icon="thumbs-down"
                      secondary
                      disabled={busy || seconds === 0}
                      onPress={() =>
                        setConfirmation({
                          title: "Confirm challenge",
                          text: "Send this photo to Google Gemini to check the prompt? Only a clear mismatch costs its owner one life. Each photo gets one AI review.",
                          action: async () => {
                            const result = await mediaCall<{ snapshot: Party }>({
                              action: "challenge",
                              round_id: round.id,
                              entry_id: entry.id,
                            });
                            apply(result.snapshot);
                          },
                        })
                      }
                    />
                  )}
                {!finished && round.phase === "voting" && eligible && (
                  <Button
                    title={
                      round.my_vote === entry.id
                        ? "Voted"
                        : entry.is_mine
                          ? "Your photo — no self-vote"
                          : "Vote for photo"
                    }
                    secondary
                    disabled={
                      busy || !!round.my_vote || entry.is_mine || seconds === 0
                    }
                    onPress={() =>
                      setConfirmation({
                        title: "Confirm vote",
                        text: "Your vote cannot be changed.",
                        action: () =>
                          request("game_vote", {
                            p_round_id: round.id,
                            p_entry_id: entry.id,
                          }),
                      })
                    }
                  />
                )}
              </Card>
            ))
          )}
          {!!mediaError && (
            <>
              <Body>{mediaError}</Body>
              <Button
                title="Reload photos"
                secondary
                onPress={() => setMediaRetry((value) => value + 1)}
              />
            </>
          )}
        </>
      )}
      {round.results && (
        <Card>
          <Label>THIS ROUND</Label>
          {round.results.map((result) => (
            <Text key={result.user_id} style={{ fontFamily: F.body, fontSize: 15, lineHeight: 22, color: result.life_lost ? C.error : C.green }}>
              {result.display_name}: {result.life_lost ? "Lost 1 life" : result.status === "accepted" ? "Photo accepted" : result.status === "missing" ? "No photo submitted" : result.status === "rejected" ? "Photo rejected" : result.status}
              {result.life_lost && result.status === "missing" ? " · no photo submitted" : result.life_lost && result.status === "rejected" ? " · photo rejected" : ""}
              {result.saved_by === "shield"
                ? " · shield blocked the life loss"
                : result.saved_by === "skipRound"
                  ? " · skipped, no life lost"
                  : ""}
              {result.points_added ? ` · +${result.points_added} points` : ""}
            </Text>
          ))}
        </Card>
      )}
      {!finished && (
        <GameChat roomId={party.id} matchId={match.id} userId={userId} />
      )}
      <Card>
        <Label>{match.mode === "battle" ? "SCOREBOARD" : "LIVES"}</Label>
        {match.players.map((player) => (
          <View key={player.user_id} style={s.spread}>
            <Text style={{ flex: 1, color: C.green, fontFamily: F.bold }}>
              {player.display_name}
              {player.user_id === userId ? " (You)" : ""}
            </Text>
            <Body>
              {player.forfeited
                ? "Left"
                : match.mode === "battle"
                  ? `${player.score} points`
                  : <>{renderLives(player.user_id)}{
                      player.skipped &&
                      (round.phase === "submission" || round.phase === "review")
                        ? " · skipping"
                        : ""
                    }</>}
            </Body>
          </View>
        ))}
      </Card>
      {!!error && (
        <>
          <Body>{error}</Body>
          <Button
            title="Refresh game"
            secondary
            disabled={busy}
            onPress={() => void act(refresh)}
          />
        </>
      )}
      {finished && (
        <>
          {host ? (
            <Button
              title="Return to lobby for rematch"
              loading={busy}
              onPress={() =>
                void act(async () => {
                  await request("game_rematch", {
                    p_room_id: party.id,
                    p_match_id: match.id,
                  });
                  lobby();
                })
              }
            />
          ) : (
            <Body>Waiting for the host to return the party to the lobby.</Body>
          )}
        </>
      )}
      {!finished && round.phase === "review" && me && !me.forfeited && (
        <View style={{ gap: 8 }}>
          <Button
            title={`${round.review_ready ? "Voted to skip" : "Skip review"} (${round.review_ready_count ?? 0}/${round.review_eligible_count ?? match.players.filter((player) => !player.forfeited).length})`}
            secondary
            loading={skipPending}
            disabled={busy || seconds === 0 || !!round.review_ready}
            onPress={() => void skipReview()}
          />
          {!!skipError && <Text accessibilityLiveRegion="polite" style={{ color: C.error, fontFamily: F.body }}>{skipError}</Text>}
        </View>
      )}
      <Button
        title={finished ? "Leave room" : "Leave match"}
        secondary
        disabled={busy}
        onPress={() =>
          setConfirmation({
            title: finished ? "Confirm leave" : "Confirm forfeit",
            text: finished
              ? "Leave this party room?"
              : "Leaving forfeits this match. Closing or refreshing the browser does not forfeit.",
            action: async () => {
              await leave();
              home();
            },
          })
        }
      />
      <Modal visible={!!expandedPhoto} transparent animationType="fade" onRequestClose={() => setExpandedPhoto(null)}>
        <View style={{ flex: 1, backgroundColor: "#000000EE", justifyContent: "center", padding: 24 }}>
          {expandedPhoto && <Image source={{ uri: expandedPhoto }} style={{ width: "100%", height: "80%" }} resizeMode="contain" />}
          <Button title="Close photo" secondary onPress={() => setExpandedPhoto(null)} />
        </View>
      </Modal>
      <Modal
        visible={!!confirmation}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmation(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "#123D2ACC",
            justifyContent: "center",
            padding: 24,
          }}
        >
          <Card>
            <Title small>{confirmation?.title}</Title>
            <Body>{confirmation?.text}</Body>
            <Button
              title={confirmation?.title || "Confirm"}
              onPress={() => {
                const action = confirmation?.action;
                setConfirmation(null);
                if (action) void act(action);
              }}
            />
            <Button
              title="Cancel"
              secondary
              onPress={() => setConfirmation(null)}
            />
          </Card>
        </View>
      </Modal>
    </>
  );
}


function GameChat({
  roomId,
  matchId,
  userId,
}: {
  roomId: string;
  matchId: string;
  userId: string | null;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    void loadChatMessages(matchId)
      .then((loaded) => {
        if (!cancelled) setMessages(loaded);
      })
      .catch((reason) => {
        if (!cancelled) setError(partyError(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    let unsubscribe = () => {};
    try {
      unsubscribe = subscribeToChat(
        matchId,
        (message) => {
          if (cancelled) return;
          setMessages((current) => {
            if (current.some((item) => item.id === message.id)) return current;
            return [...current, message]
              .sort((a, b) =>
                `${a.created_at}-${a.id}`.localeCompare(
                  `${b.created_at}-${b.id}`,
                ),
              )
              .slice(-50);
          });
        },
        (reason) => {
          if (!cancelled) setError(partyError(reason));
        },
      );
    } catch (reason) {
      void Promise.resolve().then(() => {
        if (!cancelled) setError(partyError(reason));
      });
    }

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [matchId]);

  async function send() {
    if (!draft.trim() || sending) return;

    setSending(true);
    setError("");
    try {
      const message = await sendChatMessage(roomId, matchId, draft);
      setMessages((current) =>
        current.some((item) => item.id === message.id)
          ? current
          : [...current, message].slice(-50),
      );
      setDraft("");
    } catch (reason) {
      setError(partyError(reason));
    } finally {
      setSending(false);
    }
  }

  return (
    <Card>
      <View style={s.spread}>
        <Label>GAME CHAT</Label>
        <Body>{draft.length}/{CHAT_MAX_LENGTH}</Body>
      </View>
      <ScrollView
        accessibilityLabel="Chat messages"
        nestedScrollEnabled
        style={{ maxHeight: 190 }}
        contentContainerStyle={{ gap: 8 }}
      >
        {loading ? (
          <Body>Loading chat…</Body>
        ) : (
          messages.map((message) => {
            const mine = message.user_id === userId;
            return (
              <View
                key={message.id}
                style={{
                  alignSelf: mine ? "flex-end" : "flex-start",
                  maxWidth: "88%",
                  backgroundColor: mine ? C.green : C.pale,
                  borderRadius: 14,
                  paddingHorizontal: 12,
                  paddingVertical: 9,
                }}
              >
                <Text
                  style={{
                    color: mine ? C.yellow : C.green,
                    fontFamily: F.bold,
                    fontSize: 12,
                  }}
                >
                  {message.display_name}
                </Text>
                <Text
                  style={{
                    color: mine ? C.cream : C.green,
                    fontFamily: F.body,
                    fontSize: 14,
                    lineHeight: 20,
                  }}
                >
                  {message.body}
                </Text>
              </View>
            );
          })
        )}
      </ScrollView>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <TextInput
          accessibilityLabel="Chat message"
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={() => void send()}
          placeholder="Type a message..."
          placeholderTextColor={C.muted}
          maxLength={CHAT_MAX_LENGTH}
          returnKeyType="send"
          style={[s.input, { flex: 1, minWidth: 0 }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send message"
          accessibilityState={{ disabled: !draft.trim() || sending, busy: sending }}
          disabled={!draft.trim() || sending}
          onPress={() => void send()}
          style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: C.green, alignItems: "center", justifyContent: "center", opacity: !draft.trim() || sending ? 0.5 : 1 }}
        >
          <Icon name="send" size={20} color={C.cream} />
        </Pressable>
      </View>
      {!!error && <Body>{error}</Body>}
    </Card>
  );
}
