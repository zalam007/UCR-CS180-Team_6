import React, { useEffect, useRef, useState } from "react";
import { Redirect } from "expo-router";
import * as Crypto from "expo-crypto";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import {
  Avatar,
  Body,
  Button,
  Card,
  Label,
  Title,
  s,
} from "./ui/components";
import { C, F } from "./ui/theme";
import { difficultyInfo, type Difficulty, type Mode } from "../domain/game/engine";
import { useGameAudio } from "../application/audio/context";
import { useParty } from "../application/party/context";
import {
  partyError,
  partyRpc,
  type Party,
} from "../infrastructure/party/service";

export const modeNames = {
  album: "Album Hunt",
  live: "Live Hunt",
  battle: "Photo Battle",
};

const gameModes = ["album", "live", "battle"] as const;

export function ModeSwitcher({
  mode,
  onChange,
  disabled = false,
}: {
  mode: Mode;
  onChange: (mode: Mode) => void;
  disabled?: boolean;
}) {
  const { playEffect } = useGameAudio();
  const index = gameModes.indexOf(mode);
  const orderedModes = [
    gameModes[(index + gameModes.length - 1) % gameModes.length],
    mode,
    gameModes[(index + 1) % gameModes.length],
  ];
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel="Game mode"
      style={modeStyles.options}
    >
      {orderedModes.map((option) => {
        const selected = option === mode;
        return (
          <Pressable
            key={option}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected, disabled }}
            disabled={disabled}
            onPress={() => {
              if (selected) return;
              void playEffect("click");
              onChange(option);
            }}
            style={({ pressed }) => [
              modeStyles.option,
              selected && modeStyles.selected,
              (disabled || pressed) && modeStyles.dimmed,
            ]}
          >
            <Text style={[modeStyles.text, selected && modeStyles.selectedText]}>
              {modeNames[option]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const modeStyles = StyleSheet.create({
  options: {
    alignSelf: "stretch",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  option: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#DCDDD4",
    backgroundColor: "#F5F4EF",
  },
  selected: {
    flex: 1.35,
    minHeight: 50,
    backgroundColor: C.yellow,
    borderColor: C.green,
    boxShadow: "0px 2px 0px #123D2A",
  },
  dimmed: { opacity: 0.75 },
  text: { color: "#526458", fontFamily: F.bold, fontSize: 12, textAlign: "center" },
  selectedText: { color: C.green, fontFamily: F.title, fontSize: 17 },
});

export function GameNameField() {
  const { name, setName } = useParty();
  return (
    <View style={{ gap: 8 }}>
      <Label>GAME NAME</Label>
      <TextInput
        accessibilityLabel="Game name"
        value={name}
        onChangeText={setName}
        maxLength={24}
        placeholder="Your game name"
        placeholderTextColor={C.muted}
        style={s.input}
      />
    </View>
  );
}

export function PartyName({ onSave }: { onSave?: (value: string) => void } = {}) {
  const { name, setName } = useParty();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  if (editing) return (
    <TextInput
      accessibilityLabel="Your name"
      autoFocus
      maxLength={24}
      value={draft}
      onChangeText={setDraft}
      onBlur={() => {
        const clean = draft.trim();
        if (clean && clean !== name) {
          setName(clean);
          onSave?.(clean);
        }
        setEditing(false);
      }}
      style={{ color: C.green, fontFamily: F.bold, fontSize: 18, borderBottomWidth: 1, borderColor: C.green, padding: 8 }}
    />
  );
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Edit your name" onPress={() => { setDraft(name); setEditing(true); }}>
      <Text style={{ color: C.green, fontFamily: F.bold, fontSize: 18, textDecorationLine: "underline" }}>{name}</Text>
    </Pressable>
  );
}

export function PartyLobby({
  onHome,
  onInvite,
}: {
  onHome: () => void;
  onInvite: () => void;
}) {
  const {
    party,
    userId,
    connection,
    error,
    name,
    ready,
    settings,
    setMode,
    setReviewTime,
    setPowerups,
    setDifficulty,
    leave,
    retry,
    apply,
  } = useParty();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const startRequest = useRef<string | null>(null);
  const [countdown, setCountdown] = useState(3);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  const canStart = !!party && party.status === "lobby" &&
    Date.parse(party.expires_at) > now && party.members.length >= 2 &&
    party.members.every((member) => member.ready) && connection === "live" && !busy;
  const roomId = party?.id;
  const revision = party?.revision;
  const isHost = party?.host_id === userId;
  useEffect(() => {
    if (!canStart || !roomId || revision === undefined) return;
    const deadline = Date.now() + 3000;
    startRequest.current = null;
    const update = () => setCountdown(Math.max(1, Math.ceil((deadline - Date.now()) / 1000)));
    const first = setTimeout(update, 0);
    const ticker = setInterval(update, 100);
    const start = setTimeout(() => {
      if (!isHost) return;
      startRequest.current = Crypto.randomUUID();
      void partyRpc<Party>("game_start", {
        p_room_id: roomId,
        p_revision: revision,
        p_request_id: startRequest.current,
      }).then(apply).catch((e) => setActionError(partyError(e)));
    }, 3000);
    return () => { clearTimeout(first); clearInterval(ticker); clearTimeout(start); };
  }, [canStart, roomId, revision, isHost, apply]);
  async function act(operation: () => Promise<unknown>) {
    setBusy(true);
    setActionError("");
    try {
      await operation();
    } catch (e) {
      setActionError(partyError(e));
    } finally {
      setBusy(false);
    }
  }
  if (!party)
    return (
      <>
        <Title>Your party room</Title>
        <Body>
          {connection === "connecting"
            ? "Restoring your guest session…"
            : "Create a room or enter a friend's code to join a party."}
        </Body>
        {!!error && <Body>{error}</Body>}
        <Button
          title="Retry connection"
          secondary
          loading={busy}
          onPress={() => void act(retry)}
        />
        <Button title="Back to home" onPress={onHome} />
      </>
    );

  if (
    party.match &&
    (party.status === "playing" || party.status === "finished")
  ) {
    return <Redirect href="/match" />;
  }
  const host = party.host_id === userId;
  const me = party.members.find((m) => m.user_id === userId);
  const expired =
    party.status !== "lobby" || Date.parse(party.expires_at) <= now;
  return (
    <>
      {host ? (
        <ModeSwitcher
          mode={party.mode}
          disabled={expired || busy}
          onChange={(mode) => void act(() => setMode(mode))}
        />
      ) : (
        <Label>{modeNames[party.mode]} · PARTY LOBBY</Label>
      )}
      {!!actionError && <Body>{actionError}</Body>}
      {connection !== "live" && <Body>Reconnecting to live updates. Your room is saved.</Body>}
      <Card style={{ backgroundColor: C.green }}>
        <Text style={{ color: C.cream, fontFamily: F.bold }}>ROOM CODE</Text>
        <Text
          accessibilityLabel="Party invite code"
          selectable
          style={{
            color: C.cream,
            fontFamily: F.title,
            fontSize: 40,
            letterSpacing: 5,
          }}
        >
          {party.code}
        </Text>
        <Button
          title={copied ? "Copied!" : "Copy code"}
          secondary
          onPress={() =>
            void act(async () => {
              await Clipboard.setStringAsync(party.code);
              setCopied(true);
            })
          }
        />
      </Card>
      <View style={s.spread}>
        <Label>YOUR CREW</Label>
        <Body>{party.members.length}/8 players</Body>
      </View>
      <Card>
        {party.members.map((member, index) => (
          <View key={member.user_id} style={s.spread}>
            <View style={[s.row, { flex: 1 }]}>
              <Avatar
                name={member.display_name}
                color={["#FFD85A", "#BDD9F2", "#FFBA95", "#C5D6B1"][index % 4]}
              />
              {member.user_id === userId ? (
                <View style={{ flex: 1 }}>
                  <PartyName onSave={(value) => void act(() => ready(!!me?.ready, value))} />
                  <Text style={{ color: C.green, fontFamily: F.body }}>
                    {member.user_id === party.host_id ? "You · Host" : "You"}
                  </Text>
                </View>
              ) : (
                <Text style={{ flex: 1, color: C.green, fontFamily: F.bold }}>
                  {member.display_name}{member.user_id === party.host_id ? " (Host)" : ""}
                </Text>
              )}
            </View>
            <Text style={{ color: C.green, fontFamily: F.body }}>
              {member.ready ? "Readied" : "Not ready"}
            </Text>
          </View>
        ))}
        <Button title="Invite friends" secondary onPress={onInvite} />
      </Card>
      <Button
        title={canStart ? `Starting in ${countdown} · tap to unready` : me?.ready ? "Readied" : "Ready Up"}
        loading={busy}
        disabled={expired || !name.trim()}
        onPress={() => void act(() => ready(!me?.ready))}
      />
      <Card>
        <Label>EXPEDITION SETTINGS</Label>
        <Body>
          {party.timer}s per round ·{" "}
          {party.mode === "battle"
            ? `${party.rounds} rounds`
            : `${party.lives} lives`}{" "}
          · {party.powerups ? "powerups on" : "powerups off"} ·{" "}
          {difficultyInfo[party.difficulty ?? "mixed"].label.toLowerCase()}{" "}
          prompts
        </Body>
        {host && (
          <Button
            title={editing ? "Done editing" : "Edit game settings"}
            secondary
            disabled={expired}
            onPress={() => setEditing(!editing)}
          />
        )}
        {host && editing && (
          <>
            <Label>ROUND TIMER</Label>
            <View style={s.row}>
              {[15, 30, 60].map((timer) => (
                <Button
                  key={timer}
                  title={`${timer}s`}
                  secondary={party.timer !== timer}
                  disabled={busy}
                  onPress={() =>
                    void act(() => settings(timer, party.lives, party.rounds))
                  }
                />
              ))}
            </View>
            <Label>{party.mode === "battle" ? "ROUNDS" : "LIVES"}</Label>
            <View style={s.row}>
              {[1, 3, 5].map((value) => (
                <Button
                  key={value}
                  title={`${value}`}
                  secondary={(party.mode === "battle" ? party.rounds : party.lives) !== value}
                  disabled={busy}
                  onPress={() =>
                    void act(() =>
                      settings(
                        party.timer,
                        party.mode === "battle" ? party.lives : value,
                        party.mode === "battle" ? value : party.rounds,
                      ),
                    )
                  }
                />
              ))}
            </View>
            {party.mode !== "battle" && (
              <>
                <Label>REVIEW TIME</Label>
                <View style={s.row}>
                  {[10, 15, 30, 60].map((seconds) => (
                    <Button key={seconds} title={`${seconds}s`} secondary={(party.review_seconds ?? 10) !== seconds}
                      disabled={busy} onPress={() => void act(() => setReviewTime(seconds))} />
                  ))}
                </View>
              </>
            )}
            <Label>POWERUPS</Label>
            <View style={s.row}>
              {[true, false].map((on) => (
                <Button
                  key={String(on)}
                  title={on ? "On" : "Off"}
                  secondary={party.powerups !== on}
                  disabled={busy}
                  onPress={() => void act(() => setPowerups(on))}
                />
              ))}
            </View>
            <Label>PROMPT DIFFICULTY</Label>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {(["easy", "medium", "hard", "mixed"] as Difficulty[]).map(
                (d) => (
                  <Button
                    key={d}
                    title={difficultyInfo[d].label}
                    secondary={(party.difficulty ?? "mixed") !== d}
                    disabled={busy}
                    onPress={() => void act(() => setDifficulty(d))}
                  />
                ),
              )}
            </View>
            <Body>{difficultyInfo[party.difficulty ?? "mixed"].blurb}</Body>
          </>
        )}
      </Card>
      {expired ? <Body>This room has expired. Leave it to create a new one.</Body>
        : party.members.length < 2 ? <Body>Invite at least one friend to start.</Body> : null}
      {!!error && !actionError && <Body>{error}</Body>}
      {!!error && (
        <Button
          title="Refresh room"
          secondary
          disabled={busy}
          onPress={() => void act(retry)}
        />
      )}
      <Button
        title="Leave room"
        secondary
        loading={busy}
        onPress={() =>
          void act(async () => {
            await leave();
            onHome();
          })
        }
      />
    </>
  );
}
