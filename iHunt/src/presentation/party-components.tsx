import React, { useEffect, useRef, useState } from "react";
import { Redirect } from "expo-router";
import * as Crypto from "expo-crypto";
import { Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import {
  Avatar,
  Body,
  Button,
  Card,
  Field,
  Label,
  Title,
  s,
} from "./ui/components";
import { C, F } from "./ui/theme";
import { difficultyInfo, type Difficulty } from "../domain/game/engine";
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

export function PartyName() {
  const { name, setName } = useParty();
  return (
    <Field
      label="YOUR PARTY NAME"
      value={name}
      onChangeText={setName}
      placeholder="Your name (24 characters max)"
    />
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
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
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
      <Label>{modeNames[party.mode]} · PARTY LOBBY</Label>
      <Title>Gather your crew.</Title>
      <Body>
        {connection === "live"
          ? "Live room updates connected."
          : "Reconnecting to live updates. Your room is saved."}
      </Body>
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
        <Text style={{ color: C.cream, fontFamily: F.body }}>
          Send this code to your friends. They can enter it in Join with a room
          code.
        </Text>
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
              <Text style={{ flex: 1, color: C.green, fontFamily: F.bold }}>
                {member.display_name}
                {member.user_id === userId ? " (You)" : ""}
              </Text>
            </View>
            <Text style={{ color: C.green, fontFamily: F.body }}>
              {member.user_id === party.host_id
                ? "HOST"
                : member.ready
                  ? "Ready"
                  : "Not ready"}
            </Text>
          </View>
        ))}
        <Button title="Invite friends" secondary onPress={onInvite} />
      </Card>
      <PartyName />
      <Button
        title={me?.ready ? "Mark not ready / save name" : "Ready / save name"}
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
                  secondary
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
      <Body>
        {expired
          ? "This room has expired. Leave it to create a new one."
          : party.members.length < 2
            ? "Invite at least one friend to start."
            : "Everyone must be ready before the host starts."}
      </Body>
      {host && (
        <Button
          title="Start the hunt"
          loading={busy}
          disabled={
            expired ||
            party.members.length < 2 ||
            party.members.some((member) => !member.ready)
          }
          onPress={() =>
            void act(async () => {
              if (!startRequest.current)
                startRequest.current = Crypto.randomUUID();
              apply(
                await partyRpc<Party>("game_start", {
                  p_room_id: party.id,
                  p_revision: party.revision,
                  p_request_id: startRequest.current,
                }),
              );
            })
          }
        />
      )}
      {!host && <Body>Waiting for the host to start the match.</Body>}
      {!!(actionError || error) && <Body>{actionError || error}</Body>}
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
      <Body>
        Rooms expire after 24 hours. Closing the tab keeps your place; use Leave
        room to leave. If the host leaves, the next player becomes host.
      </Body>
    </>
  );
}
