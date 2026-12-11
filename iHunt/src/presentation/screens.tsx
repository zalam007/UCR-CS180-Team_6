import { Asset } from "expo-asset";
import { useGameMusic } from "../application/audio/use-game-music";
import { useGameAudio } from "../application/audio/context";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as Picker from "expo-image-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { authError, useAuth } from "../auth/context";
import { useGame } from "../application/game/context";
import { useParty } from "../application/party/context";

import { type Mode } from "../domain/game/engine";

import { partyError } from "../infrastructure/party/service";
import {
  ensureProfile,
  inviteFriend,
  loadFriends,
  loadPartyInvites,
  removeFriend,
  respondToFriendRequest,
  respondToPartyInvite,
  searchPeople,
  sendFriendRequest,
  socialConfigured,
  socialError,
  type FriendSearchResult,
  type FriendSnapshot,
  type PartyInvite,
  type SocialProfile,
} from "../infrastructure/social/service";
import { GameNameField, ModeSwitcher, PartyLobby, modeNames } from "./party-components";
import {
  Art,
  Avatar,
  Body,
  Button,
  Card,
  Field,
  Icon,
  IconButton,
  Label,
  s,
  Title,
  Wordmark,
} from "./ui/components";
import { C, F } from "./ui/theme";
const modes: {
  id: Mode;
  title: string;
  desc: string;
  color: string;
  steps: string[];
}[] = [
    {
      id: "album",
      title: modeNames.album,
      desc: "Search your camera roll.",
      color: "#FFE1BD",
      steps: [
        "Get the same prompt as your friends.",
        "Find a matching photo in your library.",
        "Submit your photo before time runs out. Once photos are revealed, challenge any that don't match the prompt.",
      ],
    },
    {
      id: "live",
      title: modeNames.live,
      desc: "Get up. Find it. Snap it.",
      color: "#DFEDCA",
      steps: [
        "A fresh prompt starts the countdown.",
        "Find your subject and take a new photo.",
        "Submit your photo before time runs out. Once photos are revealed, challenge any that don't match the prompt.",
      ],
    },
    {
      id: "battle",
      title: modeNames.battle,
      desc: "Let the best photo win.",
      color: "#FFF0B2",
      steps: [
        "Choose or capture your best photo.",
        "Vote anonymously for your favorite.",
        "Collect votes. Climb to the top.",
      ],
    },
  ];
const go = (screen: string, params?: Record<string, string>) =>
  router.push({ pathname: "/[page]", params: { page: screen, ...params } });
const enterHome = () =>
  router.replace({ pathname: "/[page]", params: { page: "home" } });

export function Welcome() {
  const { height, width } = useWindowDimensions();

  const [backgroundUri, setBackgroundUri] = useState<string | null>(null);

  const [backgroundReady, setBackgroundReady] = useState(Platform.OS === "web");

  useEffect(() => {
    if (Platform.OS === "web") return;

    let cancelled = false;

    async function loadBackground() {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (cancelled) return;

        try {
          const asset = Asset.fromModule(
            require("../../assets/background.png"),
          );

          await asset.downloadAsync();

          if (!cancelled) {
            setBackgroundUri(asset.localUri ?? asset.uri);
            setBackgroundReady(true);
          }

          return;
        } catch (error) {
          if (attempt === 2) {
            console.warn("Welcome background preload failed", error);
          } else {
            await new Promise((resolve) => setTimeout(resolve, 1000));
          }
        }
      }

      if (!cancelled) setBackgroundReady(true);
    }

    void loadBackground();

    return () => {
      cancelled = true;
    };
  }, []);

  const logoWidth = Math.min(360, width - 48);
  const taglineSize = Math.min(30, (width - 48) * 0.1);
  return (
    <View style={st.fixedScreen}>
      {backgroundReady && (
        <Image
          source={
            backgroundUri
              ? { uri: backgroundUri }
              : require("../../assets/background.png")
          }
          style={st.screenBackground}
          resizeMode="cover"
          accessible={false}
          pointerEvents="none"
          onError={() => {
            if (backgroundUri) setBackgroundUri(null);
          }}
        />
      )}
      <SafeAreaView style={{ flex: 1 }}>
      <View
        style={[
          st.welcomeContent,
          {
            paddingTop: Math.min(64, Math.max(24, height * 0.08)),
            paddingBottom: Math.min(48, Math.max(24, height * 0.05)),
          },
        ]}
      >
        <View style={{ gap: 10, alignItems: "center" }}>
          <Label>WELCOME TO THE HUNT</Label>
          <Wordmark width={logoWidth} />
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            adjustsFontSizeToFit
            style={{
              width: "100%",
              textAlign: "center",
              fontFamily: F.title,
              fontSize: taglineSize,
              lineHeight: taglineSize * 1.2,
              color: C.green,
            }}
          >
            Find it. Snap it. Win it.
          </Text>
        </View>

        <View style={{ gap: 14 }}>
          <Button
            title="Sign In"
            icon="arrow-right"
            onPress={() => go("login")}
          />
          <Button
            title="Create Account"
            secondary
            onPress={() => go("signup")}
          />
          <Pressable
            accessibilityRole="button"
            onPress={enterHome}
            style={{
              minHeight: 48,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: C.cream,
              borderRadius: 14,
            }}
          >
            <Text style={st.bold}>Skip</Text>
          </Pressable>
        </View>
      </View>
      </SafeAreaView>
    </View>
  );
}
function Shell({
  children,
  title,
  home = false,
  onBack,
}: {
  children: React.ReactNode;
  title?: string;
  home?: boolean;
  onBack?: () => void;
}) {
  return (
    <View style={st.fixedScreen}>
      {home && (
        <Image
          source={require("../../assets/background.png")}
          style={st.screenBackground}
          resizeMode="cover"
          accessible={false}
          pointerEvents="none"
        />
      )}
      <SafeAreaView style={{ flex: 1 }}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <View style={st.container}>
          <View style={st.header}>
            {home ? (
              <Wordmark />
            ) : (
              <View style={s.row}>
                <IconButton
                  name="arrow-left"
                  label="Go back"
                  onPress={
                    onBack ||
                    (() => (router.canGoBack() ? router.back() : enterHome()))
                  }
                />
                <Text style={{ fontFamily: F.bold, color: C.green }}>
                  {title}
                </Text>
              </View>
            )}
            <View style={s.row}>
              {home && (
                <IconButton
                  name="users"
                  label="Friends"
                  onPress={() => go("friends")}
                />
              )}
              <Pressable
                accessibilityLabel="My profile"
                onPress={() => (onBack ? onBack() : go("profile"))}
              >
                <Avatar name={useGame().name} uri={useGame().photo} size={44} />
              </Pressable>
            </View>
          </View>
          {home ? (
            <View style={st.homeContent}>{children}</View>
          ) : (
            <ScrollView
              contentContainerStyle={st.content}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {children}
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}
function Note({
  children,
  error = false,
}: {
  children: React.ReactNode;
  error?: boolean;
}) {
  return (
    <Text
      accessibilityLiveRegion="polite"
      style={{
        color: error ? C.error : C.muted,
        fontFamily: F.body,
        fontSize: 12,
        lineHeight: 18,
      }}
    >
      {children}
    </Text>
  );
}
export function Home() {
  useGameMusic();

  const { party, joinInvite, userId, name: partyName } = useParty();
  const [invites, setInvites] = useState<PartyInvite[]>([]);
  const [inviteBusy, setInviteBusy] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState("");

  const refreshInvites = useCallback(async () => {
    if (!userId || !socialConfigured()) return;
    try {
      await ensureProfile(partyName);
      setInvites(await loadPartyInvites());
      setInviteError("");
    } catch (error) {
      setInviteError(socialError(error));
    }
  }, [partyName, userId]);

  useEffect(() => {
    const initial = setTimeout(() => void refreshInvites(), 0);
    const interval = setInterval(() => void refreshInvites(), 15000);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, [refreshInvites]);

  async function acceptInvite(invite: PartyInvite) {
    setInviteBusy(invite.id);
    setInviteError("");
    try {
      await joinInvite(invite.id);
      setInvites((current) => current.filter((item) => item.id !== invite.id));
      go("party");
    } catch (error) {
      setInviteError(socialError(error));
    } finally {
      setInviteBusy(null);
    }
  }

  async function declineInvite(invite: PartyInvite) {
    setInviteBusy(invite.id);
    setInviteError("");
    try {
      await respondToPartyInvite(invite.id, false, partyName);
      setInvites((current) => current.filter((item) => item.id !== invite.id));
    } catch (error) {
      setInviteError(socialError(error));
    } finally {
      setInviteBusy(null);
    }
  }

  return (
    <Shell home>
      {party && (
        <Button
          title={`Return to room ${party.code}`}
          onPress={() => go("party")}
        />
      )}
      {invites.map((invite) => (
        <Card key={invite.id} style={{ backgroundColor: "#EAF0DD", gap: 10 }}>
          <View style={s.row}>
            <Avatar name={invite.inviter_name} color="#C5D6B1" size={38} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={st.bold} numberOfLines={1} adjustsFontSizeToFit>
                {invite.inviter_name} invited you to {modeNames[invite.mode]}
              </Text>
              <Text style={st.small}>
                {invite.player_count} players · Room {invite.room_code}
              </Text>
            </View>
          </View>
          <View style={s.row}>
            <View style={{ flex: 1 }}>
              <Button
                title="Join lobby"
                icon="arrow-up-right"
                loading={inviteBusy === invite.id}
                onPress={() => void acceptInvite(invite)}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={inviteBusy === invite.id}
              onPress={() => void declineInvite(invite)}
              style={{
                padding: 14,
                opacity: inviteBusy === invite.id ? 0.5 : 1,
              }}
            >
              <Text style={st.bold}>Decline</Text>
            </Pressable>
          </View>
        </Card>
      ))}
      {!!inviteError && <Note error>{inviteError}</Note>}
      <View style={{ flex: 1, gap: 10 }}>
        {modes.map((m) => (
          <Pressable
            key={m.id}
            accessibilityRole="button"
            accessibilityLabel={`Play ${m.title}`}
            onPress={() => go("mode", { mode: m.id })}
            style={({ pressed }) => [
              st.mode,
              {
                backgroundColor: m.color,
                transform: [{ translateY: pressed ? 3 : 0 }],
              },
            ]}
          >
            <View style={{ flex: 1, gap: 4 }}>
              <Text
                style={{ fontFamily: F.title, fontSize: 24, color: C.green }}
              >
                {m.title}
              </Text>
              <Text
                style={{
                  fontFamily: F.body,
                  color: C.green,
                  fontSize: 12,
                  lineHeight: 18,
                }}
              >
                {m.desc}
              </Text>
              <View style={st.play}>
                <Text style={st.bold}>Let’s play</Text>
                <Icon name="arrow-right" size={17} />
              </View>
            </View>
            <Art mode={m.id} compact />
          </Pressable>
        ))}
      </View>
      <Button
        title="Join with a room code"
        secondary
        icon="hash"
        onPress={() => go("join")}
      />
    </Shell>
  );
}
function ModeDetails() {
  const { mode } = useLocalSearchParams<{ mode: Mode }>();
  const m = modes.find((x) => x.id === mode) || modes[0];
  useGameMusic(m.id);
  const party = useParty();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function createParty() {
    setBusy(true);
    setError("");
    try {
      await party.create(m.id);
      go("party");
    } catch (e) {
      setError(partyError(e));
    } finally {
      setBusy(false);
    }
  }
  async function leaveStaleRoom() {
    setBusy(true);
    setError("");
    try {
      await party.leaveCurrent();
    } catch (e) {
      setError(partyError(e));
    } finally {
      setBusy(false);
    }
  }
  const currentRoomError = /leave your current room/i.test(error);
  return (
    <Shell title="Home" onBack={enterHome}>
      <View style={[st.modeHero, { backgroundColor: m.color }]}>
        <Art mode={m.id} large />
        <ModeSwitcher
          mode={m.id}
          disabled={busy}
          onChange={(mode) => router.setParams({ mode })}
        />
      </View>
      <Title small>Here’s the game plan.</Title>
      {m.steps.map((step, i) => (
        <View key={step} style={s.row}>
          <View style={st.number}>
            <Text style={st.bold}>{i + 1}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Body>{step}</Body>
          </View>
        </View>
      ))}
      <Card>
        <View style={s.spread}>
          <Label>{m.id === "album" ? "30" : "60"} SEC / ROUND</Label>
          <Label>
            {m.id === "battle"
              ? "5 ROUNDS · VOTES = POINTS"
              : "3 LIVES · LAST ONE WINS"}
          </Label>
        </View>
        {m.id === "battle" && <Note>Anonymous voting. No self-votes. Shared wins welcome.</Note>}
      </Card>
      <Button
        title="Create a room"
        icon="plus"
        loading={busy}
        disabled={
          !party.name.trim() ||
          !!party.party ||
          party.connection === "connecting"
        }
        onPress={() => void createParty()}
      />
      <GameNameField />
      {!!error && <Note error>{error}</Note>}
      {currentRoomError && (
        <Button
          title="Leave current room"
          secondary
          loading={busy}
          onPress={() => void leaveStaleRoom()}
        />
      )}
      {!!party.error && <Note error>{party.error}</Note>}
      {!!party.error && (
        <Button
          title="Retry party connection"
          secondary
          onPress={() => void party.retry()}
        />
      )}
      {party.party && (
        <Button
          title={`Return to room ${party.party.code}`}
          secondary
          onPress={() => go("party")}
        />
      )}
      <Button title="Join with a code" secondary onPress={() => go("join")} />
    </Shell>
  );
}
function Join() {
  const party = useParty();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function join() {
    setBusy(true);
    setError("");
    try {
      await party.join(code);
      go("party");
    } catch (e) {
      setError(partyError(e));
    } finally {
      setBusy(false);
    }
  }
  async function leaveStaleRoom() {
    setBusy(true);
    setError("");
    try {
      await party.leaveCurrent();
    } catch (e) {
      setError(partyError(e));
    } finally {
      setBusy(false);
    }
  }
  const currentRoomError = /leave your current room/i.test(error);
  return (
    <Shell title="Join your crew">
      <Art mode="album" large />
      <Title>Got an invite?</Title>
      <GameNameField />
      <Field
        label="ROOM CODE"
        value={code}
        onChangeText={setCode}
        placeholder="Six-character invite code"
      />
      <Button
        title="Paste code"
        secondary
        icon="clipboard"
        onPress={async () => setCode(await Clipboard.getStringAsync())}
      />
      {!!error && <Note error>{error}</Note>}
      {currentRoomError && (
        <Button
          title="Leave current room"
          secondary
          loading={busy}
          onPress={() => void leaveStaleRoom()}
        />
      )}
      {!!party.error && <Note error>{party.error}</Note>}
      {!!party.error && (
        <Button
          title="Retry party connection"
          secondary
          onPress={() => void party.retry()}
        />
      )}
      <Button
        title="Join room"
        loading={busy}
        disabled={code.trim().length !== 6 || !party.name.trim()}
        onPress={join}
      />
      {party.party && (
        <Button
          title={`Return to room ${party.party.code}`}
          secondary
          onPress={() => go("party")}
        />
      )}
    </Shell>
  );
}
function Friends() {
  const { invite } = useLocalSearchParams<{ invite?: string }>();
  const { party, name: partyName } = useParty();
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<FriendSearchResult[]>([]);
  const [profile, setProfile] = useState<SocialProfile | null>(null);
  const [snapshot, setSnapshot] = useState<FriendSnapshot>({
    friends: [],
    incoming: [],
    outgoing: [],
  });
  const [invited, setInvited] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    if (!socialConfigured()) {
      setError(
        "Friends require the Supabase social migration and app configuration.",
      );
      return;
    }
    try {
      const currentProfile = await ensureProfile(partyName);
      setProfile(currentProfile);
      setSnapshot(await loadFriends());
      setError("");
    } catch (requestError) {
      setError(socialError(requestError));
    }
  }, [partyName]);

  useEffect(() => {
    const initial = setTimeout(() => void refresh(), 0);
    const interval = setInterval(() => void refresh(), 15000);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, [refresh]);

  useEffect(() => {
    const query = search.trim();
    if (query.length < 2 || !socialConfigured()) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void searchPeople(query)
        .then((matches) => {
          if (!cancelled) setResults(matches);
        })
        .catch((requestError) => {
          if (!cancelled) setError(socialError(requestError));
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [search]);

  const visibleResults = search.trim().length >= 2 ? results : [];

  async function addFriend(result: FriendSearchResult) {
    setBusy(result.user_id);
    setError("");
    try {
      await sendFriendRequest(result.username);
      await refresh();
      setResults((current) =>
        current.map((item) =>
          item.user_id === result.user_id
            ? { ...item, relationship: "outgoing" }
            : item,
        ),
      );
    } catch (requestError) {
      setError(socialError(requestError));
    } finally {
      setBusy(null);
    }
  }

  async function respond(requestId: string, accept: boolean) {
    setBusy(requestId);
    setError("");
    try {
      await respondToFriendRequest(requestId, accept);
      await refresh();
    } catch (requestError) {
      setError(socialError(requestError));
    } finally {
      setBusy(null);
    }
  }

  async function removeFromCrew(friend: SocialProfile) {
    setBusy(friend.user_id);
    setError("");
    try {
      await removeFriend(friend.user_id);
      await refresh();
    } catch (requestError) {
      setError(socialError(requestError));
    } finally {
      setBusy(null);
    }
  }

  async function sendInvite(friend: SocialProfile) {
    if (!party) {
      setError("Create or join a real party room before inviting friends.");
      return;
    }
    setBusy(friend.user_id);
    setError("");
    try {
      await inviteFriend(party.id, friend.username);
      setInvited((current) => [...current, friend.user_id]);
    } catch (requestError) {
      setError(socialError(requestError));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Shell title={invite ? "Invite your crew" : "Friends"}>
      <Title>Better together.</Title>
      <Body>Your next adventure is one invite away.</Body>
      <Card style={{ backgroundColor: C.pale }}>
        <Label>YOUR USERNAME</Label>
        <Title small>{profile ? `@${profile.username}` : "Loading…"}</Title>
        <Note>Share this username so friends can find you.</Note>
      </Card>
      <Field
        label="FIND A FRIEND"
        value={search}
        onChangeText={setSearch}
        placeholder="Search username or name"
      />
      {!!error && <Note error>{error}</Note>}
      {snapshot.incoming.length > 0 && (
        <Card>
          <Label>FRIEND REQUEST</Label>
          {snapshot.incoming.map((request) => (
            <View key={request.id} style={{ gap: 8 }}>
              <View style={s.row}>
                <Avatar name={request.display_name} />
                <View style={{ flex: 1 }}>
                  <Text style={st.bold}>{request.display_name}</Text>
                  <Note>@{request.username}</Note>
                </View>
              </View>
              <View style={s.row}>
                <View style={{ flex: 1 }}>
                  <Button
                    title="Accept"
                    loading={busy === request.id}
                    onPress={() => void respond(request.id, true)}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Button
                    title="Decline"
                    secondary
                    disabled={busy === request.id}
                    onPress={() => void respond(request.id, false)}
                  />
                </View>
              </View>
            </View>
          ))}
        </Card>
      )}
      {visibleResults.length > 0 && (
        <>
          <Label>SEARCH RESULTS</Label>
          {visibleResults.map((result) => (
            <Card key={result.user_id}>
              <View style={s.row}>
                <Avatar name={result.display_name} color="#BDD9F2" />
                <View style={{ flex: 1 }}>
                  <Text style={st.bold}>{result.display_name}</Text>
                  <Note>@{result.username}</Note>
                </View>
                {result.relationship === "friends" ? (
                  invite ? (
                    <Button
                      title={
                        invited.includes(result.user_id) ? "Invited" : "Invite"
                      }
                      disabled={invited.includes(result.user_id)}
                      loading={busy === result.user_id}
                      onPress={() => void sendInvite(result)}
                    />
                  ) : (
                    <Note>Friends</Note>
                  )
                ) : result.relationship === "outgoing" ? (
                  <Note>Pending</Note>
                ) : result.relationship === "incoming" ? (
                  <Note>Respond below</Note>
                ) : (
                  <Button
                    title="Add friend"
                    loading={busy === result.user_id}
                    onPress={() => void addFriend(result)}
                  />
                )}
              </View>
            </Card>
          ))}
        </>
      )}
      {search.trim().length >= 2 && !visibleResults.length && (
        <Card>
          <Icon name="users" size={36} />
          <Title small>No explorers found.</Title>
          <Body>Try another username or display name.</Body>
        </Card>
      )}
      <Label>YOUR CREW · {snapshot.friends.length}</Label>
      {snapshot.friends.map((friend) => (
        <Card key={friend.user_id}>
          <View style={s.row}>
            <Avatar name={friend.display_name} color="#C5D6B1" />
            <View style={{ flex: 1 }}>
              <Text style={st.bold}>{friend.display_name}</Text>
              <Note>@{friend.username}</Note>
            </View>
            <View style={{ gap: 6 }}>
              {invite && (
                <Button
                  title={
                    invited.includes(friend.user_id) ? "Invited" : "Invite"
                  }
                  disabled={invited.includes(friend.user_id)}
                  loading={busy === friend.user_id}
                  onPress={() => void sendInvite(friend)}
                />
              )}
              {!invite && (
                <Button
                  title="Remove"
                  secondary
                  loading={busy === friend.user_id}
                  onPress={() => void removeFromCrew(friend)}
                />
              )}
            </View>
          </View>
        </Card>
      ))}
      {snapshot.outgoing.length > 0 && (
        <Card>
          <Label>PENDING REQUESTS</Label>
          {snapshot.outgoing.map((request) => (
            <View key={request.id} style={s.spread}>
              <Text style={st.bold}>{request.display_name}</Text>
              <Note>@{request.username}</Note>
            </View>
          ))}
        </Card>
      )}
      <Button
        title="Add friend"
        icon="user-plus"
        secondary
        onPress={() => go("add-friend")}
      />
      <Note>
        Search by the username shown on your friend&apos;s profile. Invitations
        join the real Supabase party room.
      </Note>
    </Shell>
  );
}

function AddFriend() {
  const [username, setUsername] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { name } = useParty();

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await ensureProfile(name);
      await sendFriendRequest(username);
      setSent(true);
    } catch (requestError) {
      setError(socialError(requestError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell title="Add friend">
      <Title>Grow your crew.</Title>
      <Body>Enter your friend&apos;s exact username, including the @.</Body>
      <Field
        label="USERNAME"
        value={username}
        onChangeText={setUsername}
        placeholder="@yourfriend"
      />
      {!!error && <Note error>{error}</Note>}
      <Button
        title={sent ? "Request sent" : "Send request"}
        disabled={!username.trim() || sent}
        loading={busy}
        onPress={() => void submit()}
      />
      <Button title="Back to friends" secondary onPress={() => go("friends")} />
    </Shell>
  );
}
function Auth({ signup = false }: { signup?: boolean }) {
  const { signIn, signUp } = useAuth();
  const [name, setLocalName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function submit() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (signup) {
        const result = await signUp(email, password, name);
        if (result.needsEmailConfirmation) {
          setNotice(
            "Account created. Check your email to confirm the account, then sign in.",
          );
          return;
        }
      } else {
        await signIn(email, password);
      }
      enterHome();
    } catch (e) {
      setError(authError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Shell title={signup ? "Create account" : "Welcome back"}>
      <Wordmark />
      <Art mode="album" large />
      {signup && (
        <Field
          label="DISPLAY NAME"
          value={name}
          onChangeText={setLocalName}
          placeholder="Your display name"
        />
      )}
      <Field
        label="EMAIL"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        placeholder="you@example.com"
      />
      <Field
        label="PASSWORD"
        value={password}
        onChangeText={setPassword}
        secureTextEntry={!show}
        placeholder="At least 8 characters"
      />
      <Pressable
        onPress={() => setShow(!show)}
        style={{ minHeight: 44, justifyContent: "center" }}
      >
        <Text style={st.bold}>{show ? "Hide" : "Show"} password</Text>
      </Pressable>
      {!!error && <Note error>{error}</Note>}
      {!!notice && <Note>{notice}</Note>}
      <Button
        title={signup ? "Create account" : "Log in"}
        loading={busy}
        onPress={submit}
      />
      <Button
        title={signup ? "Already a member? Log in" : "Create an account"}
        secondary
        onPress={() =>
          router.replace({
            pathname: "/[page]",
            params: { page: signup ? "login" : "signup" },
          })
        }
      />
      {!signup && (
        <Button
          title="Forgot password?"
          secondary
          onPress={() => go("reset")}
        />
      )}
      <Button
        title="Continue as Guest"
        icon="compass"
        secondary
        onPress={enterHome}
      />
    </Shell>
  );
}
function Reset() {
  const { resetPassword } = useAuth();
  const [email, setEmail] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    setBusy(true);
    setError("");
    setDone(false);
    try {
      await resetPassword(email);
      setDone(true);
    } catch (e) {
      setError(authError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Shell title="Reset password">
      <Title>A fresh start.</Title>
      <Field
        label="EMAIL"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
      />
      <Button
        title="Send reset email"
        disabled={!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)}
        loading={busy}
        onPress={() => void submit()}
      />
      {!!error && <Note error>{error}</Note>}
      {done && (
        <Note>
          If an account exists for that email, Supabase sent a password-reset
          message.
        </Note>
      )}
    </Shell>
  );
}
function Profile() {
  const { name, setName, bio, photo, saveBio, savePhoto } = useGame();
  const { signOut, user, loading } = useAuth();
  const [editingName, setEditingName] = useState(false);
  const [editingBio, setEditingBio] = useState(false);
  const [value, setValue] = useState(name);
  const [bioValue, setBioValue] = useState(bio);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function choosePhoto() {
    setError("");
    try {
      if (Platform.OS !== "web") {
        const permission = await Picker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) throw new Error("Allow photo library access in your device settings.");
      }
      const result = await Picker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 1 });
      if (result.canceled || !result.assets[0]) return;
      const context = ImageManipulator.manipulate(result.assets[0].uri, { maxWidth: 512, maxHeight: 512 });
      const image = await context.renderAsync();
      try {
        const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.7, base64: true });
        if (!saved.base64) throw new Error("Could not prepare this photo.");
        await savePhoto(`data:image/jpeg;base64,${saved.base64}`);
      } finally {
        image.release();
        context.release();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save your photo.");
    }
  }
  async function logout() {
    setBusy(true);
    setError("");
    try {
      await signOut();
      router.replace("/");
    } catch (e) {
      setError(authError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Shell>
      <View style={st.artHero}>
        <Pressable accessibilityRole="button" accessibilityLabel="Change profile photo" onPress={() => void choosePhoto()}>
          <Avatar name={name} uri={photo} size={104} />
          <View style={{ position: "absolute", right: 0, bottom: 0, backgroundColor: C.white, borderRadius: 16, borderWidth: 1, borderColor: C.green, padding: 5 }}>
            <Icon name="camera" size={16} />
          </View>
        </Pressable>
        {photo && <Button title="Remove photo" secondary onPress={() => void savePhoto(null).catch(() => setError("Could not save your photo."))} />}
        {editingName ? (
          <TextInput accessibilityLabel="Display name" autoFocus maxLength={24} value={value} onChangeText={setValue}
            onBlur={() => { if (value.trim()) setName(value.trim()); setEditingName(false); }}
            onSubmitEditing={() => { if (value.trim()) setName(value.trim()); setEditingName(false); }}
            style={{ fontFamily: F.title, fontSize: 28, color: C.green, textAlign: "center", minWidth: 160 }} />
        ) : (
          <Pressable accessibilityRole="button" accessibilityLabel="Edit display name" style={{ borderBottomWidth: 1, borderBottomColor: C.green }} onPress={() => { setValue(name); setEditingName(true); }}>
            <Title>{name}</Title>
          </Pressable>
        )}
        {editingBio ? (
          <TextInput accessibilityLabel="Bio" autoFocus maxLength={120} value={bioValue} onChangeText={setBioValue}
            onBlur={() => { setEditingBio(false); void saveBio(bioValue.trim()).catch(() => setError("Could not save your bio.")); }}
            onSubmitEditing={() => { setEditingBio(false); void saveBio(bioValue.trim()).catch(() => setError("Could not save your bio.")); }}
            style={{ fontFamily: F.body, color: C.green, textAlign: "center", minWidth: 200 }} />
        ) : (
          <Pressable accessibilityRole="button" accessibilityLabel="Edit bio" style={{ flexDirection: "row", alignItems: "center", gap: 6 }} onPress={() => { setBioValue(bio); setEditingBio(true); }}>
            <Body>{bio || "Add a bio"}</Body>
            <Icon name="edit-2" size={14} />
          </Pressable>
        )}
      </View>
      <Button
        title="Settings"
        icon="settings"
        secondary
        onPress={() => go("settings")}
      />
      {user && !user.is_anonymous ? (
        <Button
          title="Sign out"
          secondary
          icon="log-out"
          loading={busy}
          onPress={() => void logout()}
        />
      ) : (
        <>
          <Button title="Create an account" secondary disabled={loading} onPress={() => go("signup")} />
          <Button title="Sign in" secondary disabled={loading} onPress={() => go("login")} />
        </>
      )}
      {!!error && <Note error>{error}</Note>}
    </Shell>
  );
}
function Settings() {
  const { haptics, setHaptics } = useGame();
  const {
    musicEnabled,
    toggleMusic,
    volume,
    setVolume,
    effectsEnabled,
    effectsVolume,
    toggleEffects,
    setEffectsVolume,
  } = useGameAudio();
  return (
    <Shell title="Settings">
      <Title>Your way to play.</Title>
      <Card>
        <View style={s.spread}>
          <Text style={st.bold}>Haptic feedback</Text>
          <Switch
            accessibilityLabel="Haptic feedback"
            value={haptics}
            onValueChange={(v) => {
              setHaptics(v);
              if (v && Platform.OS !== "web") void Haptics.selectionAsync();
            }}
            trackColor={{ true: C.leaf }}
          />
        </View>
        <Body>Feel a tap when you submit a photo on a supported phone.</Body>
      </Card>
      <Card>
        <Label>AUDIO SETTINGS</Label>

        <View style={s.spread}>
          <Text style={st.bold}>Background music</Text>
          <Switch
            accessibilityLabel="Background music"
            value={musicEnabled}
            onValueChange={toggleMusic}
            trackColor={{ true: C.leaf }}
          />
        </View>

        <Body>Music volume: {Math.round(volume * 100)}%</Body>

        <View style={[s.row, { gap: 12 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Decrease music volume"
            onPress={() => setVolume(Math.round((volume - 0.1) * 10) / 10)}
            style={{
              backgroundColor: C.cream,
              borderRadius: 12,
              padding: 14,
              minWidth: 60,
              alignItems: "center",
            }}
          >
            <Text style={st.bold}>−</Text>
          </Pressable>

          <View style={{ flex: 1, alignItems: "center" }}>
            <Text style={st.bold}>{Math.round(volume * 100)}%</Text>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Increase music volume"
            onPress={() => setVolume(Math.round((volume + 0.1) * 10) / 10)}
            style={{
              backgroundColor: C.cream,
              borderRadius: 12,
              padding: 14,
              minWidth: 60,
              alignItems: "center",
            }}
          >
            <Text style={st.bold}>+</Text>
          </Pressable>
        </View>

        <Body>Music changes automatically for each game mode.</Body>
      </Card>
      <Card>
        <Label>SOUND EFFECTS</Label>

        <View style={s.spread}>
          <Text style={st.bold}>Game sound effects</Text>
          <Switch
            accessibilityLabel="Game sound effects"
            value={effectsEnabled}
            onValueChange={toggleEffects}
            trackColor={{ true: C.leaf }}
          />
        </View>

        <Body>Sound effects volume: {Math.round(effectsVolume * 100)}%</Body>

        <View style={[s.row, { gap: 12 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Decrease sound effects volume"
            onPress={() =>
              setEffectsVolume(Math.round((effectsVolume - 0.1) * 10) / 10)
            }
            style={{
              backgroundColor: C.cream,
              borderRadius: 12,
              padding: 14,
              minWidth: 60,
              alignItems: "center",
            }}
          >
            <Text style={st.bold}>−</Text>
          </Pressable>

          <View style={{ flex: 1, alignItems: "center" }}>
            <Text style={st.bold}>{Math.round(effectsVolume * 100)}%</Text>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Increase sound effects volume"
            onPress={() =>
              setEffectsVolume(Math.round((effectsVolume + 0.1) * 10) / 10)
            }
            style={{
              backgroundColor: C.cream,
              borderRadius: 12,
              padding: 14,
              minWidth: 60,
              alignItems: "center",
            }}
          >
            <Text style={st.bold}>+</Text>
          </Pressable>
        </View>
      </Card>
    </Shell>
  );
}
export function Screens({ screen }: { screen: string }) {
  switch (screen) {
    case "party":
      return (
        <Shell title="Party room">
          <PartyLobby
            onHome={enterHome}
            onInvite={() => go("friends", { invite: "yes" })}
          />
        </Shell>
      );
    case "home":
      return <Home />;
    case "mode":
      return <ModeDetails />;
    case "join":
      return <Join />;
    case "lobby":
      return (
        <Shell title="Party room">
          <PartyLobby
            onHome={enterHome}
            onInvite={() => go("friends", { invite: "yes" })}
          />
        </Shell>
      );
    case "friends":
      return <Friends />;
    case "add-friend":
      return <AddFriend />;
    case "profile":
      return <Profile />;
    case "settings":
      return <Settings />;
    case "login":
      return <Auth />;
    case "signup":
      return <Auth signup />;
    case "reset":
      return <Reset />;
    case "game":
      return <Redirect href="/match" />;
    default:
      return <Home />;
  }
}
const st = StyleSheet.create({
  screenBackground: {
    ...StyleSheet.absoluteFill,
    width: "100%",
    height: "100%",
  },
  fixedScreen: {
    flex: 1,
    minHeight: 0,
    overflow: "hidden",
    backgroundColor: C.cream,
  },
  welcomeContent: {
    flex: 1,
    minHeight: 0,
    width: "100%",
    maxWidth: 520,
    alignSelf: "center",
    paddingHorizontal: 24,
    paddingVertical: 16,
    justifyContent: "space-between",
    gap: 12,
  },
  welcomeArt: {
    flex: 1,
    minHeight: 0,
    maxHeight: 260,
    backgroundColor: "#EAF0DD",
    borderRadius: 24,
    borderWidth: 2,
    borderColor: C.green,
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
    gap: 8,
  },
  welcomeBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 10,
    backgroundColor: C.yellow,
    borderRadius: 12,
  },
  container: {
    flex: 1,
    minHeight: 0,
    width: "100%",
    maxWidth: 520,
    alignSelf: "center",
  },
  header: {
    paddingHorizontal: 24,
    paddingVertical: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  content: { padding: 24, paddingTop: 8, gap: 24, paddingBottom: 36 },
  homeContent: {
    flex: 1,
    minHeight: 0,
    paddingHorizontal: 24,
    paddingTop: 8,
    paddingBottom: 16,
    gap: 12,
  },
  mode: {
    paddingLeft: 20,
    paddingRight: 8,
    paddingVertical: 6,
    flex: 1,
    minHeight: 0,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 2,
    borderColor: C.green,
    borderRadius: 23,
    boxShadow: "0px 4px 0px #123D2A",
  },
  play: { flexDirection: "row", alignItems: "center", gap: 9, marginTop: 5 },
  bold: { fontFamily: F.bold, color: C.green, fontSize: 13 },
  small: { fontFamily: F.body, fontSize: 11, color: C.muted },
  artHero: {
    borderRadius: 24,
    padding: 24,
    gap: 16,
    alignItems: "center",
    backgroundColor: "#EAF0DD",
  },
  modeHero: {
    borderRadius: 24,
    alignItems: "center",
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 14,
    gap: 8,
  },
  number: {
    width: 38,
    height: 38,
    backgroundColor: C.yellow,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: C.green,
  },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: C.yellow,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: C.green,
  },
  timer: {
    width: 86,
    height: 86,
    borderRadius: 43,
    borderWidth: 7,
    borderColor: C.green,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#EAF0DD",
  },
  players: {
    flexDirection: "row",
    paddingVertical: 16,
    backgroundColor: "#EAF0DD",
    borderRadius: 20,
  },
  success: {
    height: 76,
    width: 76,
    backgroundColor: C.leaf,
    borderRadius: 38,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 4,
    borderColor: C.green,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: 12,
  },
  scrim: {
    flex: 1,
    backgroundColor: "#123D2ACC",
    padding: 24,
    alignItems: "center",
    justifyContent: "center",
  },
});
