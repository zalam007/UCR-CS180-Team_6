import { Asset } from "expo-asset";
import { useGameMusic } from "../application/audio/use-game-music";
import { useGameAudio } from "../application/audio/context";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { authError, useAuth } from "../auth/context";
import { useGame } from "../application/game/context";
import { useParty } from "../application/party/context";

import { type Mode } from "../domain/game/engine";

import { partyError } from "../infrastructure/party/service";
import { PartyLobby, PartyName } from "./party-components";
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
  tag: string;
  steps: string[];
}[] = [
    {
      id: "album",
      title: "Album Hunt",
      desc: "Search your camera roll.",
      color: "#FFE1BD",
      tag: "A CAMERA ROLL ADVENTURE",
      steps: [
        "Get the same prompt as your friends.",
        "Find a matching photo in your library.",
        "Submit, reveal, and defend your find.",
      ],
    },
    {
      id: "live",
      title: "Live Hunt",
      desc: "Get up. Find it. Snap it.",
      color: "#DFEDCA",
      tag: "READY, SET, SNAP",
      steps: [
        "A fresh prompt starts the countdown.",
        "Find your subject and take a new photo.",
        "Beat the clock to keep your lives.",
      ],
    },
    {
      id: "battle",
      title: "Photo Battle",
      desc: "Let the best photo win.",
      color: "#FFF0B2",
      tag: "A LITTLE FRIENDLY COMPETITION",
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

  const [backgroundUri, setBackgroundUri] =
    useState<string | null>(null);

  const [backgroundReady, setBackgroundReady] =
    useState(Platform.OS === "web");

  useEffect(() => {
    if (Platform.OS === "web") return;

    let cancelled = false;

    async function loadBackground() {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (cancelled) return;

        try {
          const asset = Asset.fromModule(
            require("../../assets/background.png")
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
            await new Promise(resolve => setTimeout(resolve, 1000));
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
    <SafeAreaView style={st.fixedScreen}>
      {backgroundReady && (
        <Image
          source={
            backgroundUri
              ? { uri: backgroundUri }
              : require("../../assets/background.png")
          }
          style={st.screenBackground}
          resizeMode="stretch"
          accessible={false}
          pointerEvents="none"
          onError={() => {
            if (backgroundUri) setBackgroundUri(null);
          }}
        />
      )}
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
    <SafeAreaView
      style={home ? st.fixedScreen : { flex: 1, backgroundColor: C.cream }}
    >
      {home && (
        <Image
          source={require("../../assets/background.png")}
          style={st.screenBackground}
          resizeMode="stretch"
          accessible={false}
          pointerEvents="none"
        />
      )}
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
                <Avatar name={useGame().name} size={44} />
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

  const { party } = useParty();
  return (
    <Shell home>
      {party && (
        <Button
          title={`Return to room ${party.code}`}
          onPress={() => go("party")}
        />
      )}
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
  useGameMusic(mode);
  const m = modes.find((x) => x.id === mode) || modes[0];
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
  return (
    <Shell title="The adventure">
      <View style={[st.artHero, { backgroundColor: m.color }]}>
        <Art mode={m.id} large />
        <Label>{m.tag}</Label>
        <Title>{m.title}</Title>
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
        <Note>
          {m.id === "battle"
            ? "Anonymous voting. No self-votes. Shared wins welcome."
            : "Players accept or reject each photo. Most rejections costs a life."}
        </Note>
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
      <PartyName />
      {!!error && <Note error>{error}</Note>}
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
      <Note>
        Party rooms connect real players with shared rounds and photo
        submissions.
      </Note>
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
  return (
    <Shell title="Join your crew">
      <Art mode="album" large />
      <Title>Got an invite?</Title>
      <Body>Pop in your room code. The adventure is better together.</Body>
      <PartyName />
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
      <Note>Ask your host for the code shown in their party lobby.</Note>
    </Shell>
  );
}
function Friends() {
  return (
    <Shell title="Friends">
      <Title>Better together.</Title>
      <Card>
        <Icon name="users" size={36} />
        <Title small>No friends yet.</Title>
        <Body>Play together by sharing a room code with your friends.</Body>
      </Card>
      <Button title="Join with a room code" secondary onPress={() => go("join")} />
    </Shell>
  );
}
function Auth({ signup = false }: { signup?: boolean }) {
  const { setName } = useGame();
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
        setName(name.trim());
      } else {
        const user = await signIn(email, password);
        const displayName = user.user_metadata?.display_name;
        if (typeof displayName === "string" && displayName.trim()) {
          setName(displayName.trim());
        } else {
          setName("Guest");
        }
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
      <Note>
        You can explore as a guest, or use an account to keep your identity
        across sessions.
      </Note>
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
  const { name, setName } = useGame();
  const { signOut } = useAuth();
  const [edit, setEdit] = useState(false);
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function logout() {
    setBusy(true);
    setError("");
    try {
      await signOut();
      setName("Guest");
      router.replace("/");
    } catch (e) {
      setError(authError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Shell title="Your explorer profile">
      <View style={st.artHero}>
        <Avatar name={name} size={104} />
        <Title>{name}</Title>
        <Label>ALWAYS UP FOR AN ADVENTURE</Label>
      </View>
      {edit && (
        <Field label="DISPLAY NAME" value={value} onChangeText={setValue} />
      )}
      <Button
        title={edit ? "Save profile" : "Edit profile"}
        secondary
        icon="edit-2"
        disabled={edit && !value.trim()}
        onPress={() => {
          if (edit) setName(value.trim());
          setEdit(!edit);
        }}
      />
      <Button
        title="Settings"
        icon="settings"
        secondary
        onPress={() => go("settings")}
      />
      <Button
        title="Sign out"
        secondary
        icon="log-out"
        loading={busy}
        onPress={() => void logout()}
      />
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
  const { user } = useAuth();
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
            <Text style={st.bold}>
              {Math.round(volume * 100)}%
            </Text>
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

        <Body>
          Sound effects volume: {Math.round(effectsVolume * 100)}%
        </Body>

        <View style={[s.row, { gap: 12 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Decrease sound effects volume"
            onPress={() =>
              setEffectsVolume(
                Math.round((effectsVolume - 0.1) * 10) / 10
              )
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
            <Text style={st.bold}>
              {Math.round(effectsVolume * 100)}%
            </Text>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Increase sound effects volume"
            onPress={() =>
              setEffectsVolume(
                Math.round((effectsVolume + 0.1) * 10) / 10
              )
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

      <Card>
        <Label>ACCOUNT</Label>
        {user && !(user as { is_anonymous?: boolean }).is_anonymous ? (
          <Body>
            {`Signed in as ${user.email ?? "your iHunt account"}.`}
          </Body>
        ) : (
          <Body>You’re currently playing with a guest account.</Body>
        )}
      </Card>
    </Shell>
  );
}
export function Screens({ screen }: { screen: string }) {
  switch (screen) {
    case "party":
      return (
        <Shell title="Party room">
          <PartyLobby onHome={enterHome} />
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
          <PartyLobby onHome={enterHome} />
        </Shell>
      );
    case "friends":
      return <Friends />;
    case "add-friend":
      return <Friends />;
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
