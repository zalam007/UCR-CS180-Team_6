import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AppState, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Difficulty, Mode } from "../../domain/game/engine";
import { useAuth } from "../../auth/context";
import { supabase } from "../../infrastructure/supabase/client";
import {
  ensureGuest,
  partyError,
  partyRpc,
  type Party,
} from "../../infrastructure/party/service";

type PartyContext = {
  party: Party | null;
  userId: string | null;
  name: string;
  setName: (name: string) => void;
  connection: "connecting" | "live" | "reconnecting";
  error: string;
  create: (mode: Mode) => Promise<void>;
  join: (code: string) => Promise<void>;
  joinInvite: (inviteId: string) => Promise<void>;
  leave: () => Promise<void>;
  leaveCurrent: () => Promise<void>;
  ready: (ready: boolean, displayName?: string) => Promise<void>;
  settings: (timer: number, lives: number, rounds: number) => Promise<void>;
  setMode: (mode: Mode) => Promise<void>;
  setReviewTime: (seconds: number) => Promise<void>;
  setPowerups: (enabled: boolean) => Promise<void>;
  setDifficulty: (difficulty: Difficulty) => Promise<void>;
  retry: () => Promise<void>;
  refresh: () => Promise<void>;
  apply: (party: Party) => void;
};
const Context = createContext<PartyContext | null>(null);
const nameKey = "ihunt.party.displayName";
const makeGuestName = () => `Guest${Math.floor(Math.random() * 1000).toString().padStart(3, "0")}`;

export function PartyProvider({ children }: { children: React.ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const [party, setParty] = useState<Party | null>(null);
  const current = useRef<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [name, updateName] = useState(makeGuestName);
  const [connection, setConnection] =
    useState<PartyContext["connection"]>("connecting");
  const [error, setError] = useState("");
  const mounted = useRef(true);

  const displayName = user?.user_metadata?.display_name;
  const identityId = user?.id;
  const isAnonymous = user?.is_anonymous;
  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    if (!identityId) {
      void Promise.resolve().then(() => {
        if (!cancelled) updateName(makeGuestName());
      });
      return () => { cancelled = true; };
    }
    const key = `${nameKey}.${identityId}`;
    const fallback = makeGuestName();
    void AsyncStorage.getItem(key).then((saved) => {
      if (cancelled) return;
      const accountName = typeof displayName === "string" ? displayName.trim() : "";
      const storedName = saved?.trim();
      const migratedName = isAnonymous && /^Guest\d{8}$/.test(storedName ?? "")
        ? `Guest${storedName!.slice(-3)}` : storedName;
      const resolved = accountName && (!migratedName || /^Guest(?:\d{3}|\d{8})$/.test(migratedName))
        ? accountName : migratedName || fallback;
      updateName(resolved);
      if (saved !== resolved) void AsyncStorage.setItem(key, resolved).catch(() => {});
    }).catch(() => {
      if (!cancelled) updateName(fallback);
    });
    return () => { cancelled = true; };
  }, [authLoading, displayName, identityId, isAnonymous]);

  const attach = useCallback((snapshot: Party | null) => {
    if (!snapshot) setConnection("live");
    else if (current.current !== snapshot.id) setConnection("connecting");
    current.current = snapshot?.id ?? null;
    setParty(snapshot ? { ...snapshot, received_at: Date.now() } : null);
  }, []);

  const apply = useCallback((snapshot: Party) => {
    if (current.current !== snapshot.id) return;
    const stamped = { ...snapshot, received_at: Date.now() };
    setParty((old) => (old && old.revision > stamped.revision ? old : stamped));
    setError("");
  }, []);

  const refresh = useCallback(async () => {
    const id = current.current;
    if (!id) return;
    const snapshot = await partyRpc<Party>("party_snapshot", { p_room_id: id });
    if (!mounted.current || current.current !== id) return;
    apply(snapshot);
  }, [apply]);

  const retry = useCallback(async () => {
    try {
      const id = await ensureGuest();
      if (!mounted.current) return;
      setUserId(id);
      const snapshot = await partyRpc<Party | null>("party_current");
      if (!mounted.current) return;
      attach(snapshot);
      setError("");
      if (!snapshot) setConnection("live");
    } catch (e) {
      if (mounted.current) {
        setConnection("reconnecting");
        setError(partyError(e));
      }
    }
  }, [attach]);

  useEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(retry);
    const subscription = AppState.addEventListener("change", (state) => {
      if (Platform.OS !== "web") {
        if (state === "active") supabase?.auth.startAutoRefresh();
        else supabase?.auth.stopAutoRefresh();
      }
      if (state === "active")
        void refresh().catch((e) => setError(partyError(e)));
    });
    return () => {
      mounted.current = false;
      subscription.remove();
    };
  }, [retry, refresh]);

  const partyId = party?.id;
  useEffect(() => {
    if (!partyId || !supabase) return;
    const client = supabase;
    let cancelled = false;
    const reload = () => {
      void refresh().catch((e) => {
        if (!cancelled) {
          setError(partyError(e));
          setConnection("reconnecting");
        }
      });
    };
    const channel = client
      .channel(`party:${partyId}`, {
        config: { broadcast: { replication_ready: true } },
      })
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "party_rooms",
          filter: `id=eq.${partyId}`,
        },
        reload,
      )
      .on("system", {}, (payload) => {
        if (cancelled) return;
        if (payload.status === "ok") {
          setConnection("live");
          reload();
        } else if (payload.status === "error") {
          setConnection("reconnecting");
        }
      })
      .subscribe((status) => {
        if (cancelled) return;
        if (status === "SUBSCRIBED") {
          reload();
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          setConnection("reconnecting");
        }
      });
    // Recover events missed during a reconnect. No per-second database reads/writes.
    const interval = setInterval(reload, 15000);
    return () => {
      cancelled = true;
      clearInterval(interval);
      void client.removeChannel(channel);
    };
  }, [partyId, refresh]);

  async function enter(
    action: "party_create" | "party_join",
    args: Record<string, unknown>,
  ) {
    const displayName = name.trim();
    if (!displayName || displayName.length > 24)
      throw new Error("Use a display name between 1 and 24 characters.");
    const id = await ensureGuest();
    setUserId(id);
    const roomId = await partyRpc<string>(action, {
      ...args,
      p_name: displayName,
    });
    const snapshot = await partyRpc<Party>("party_snapshot", {
      p_room_id: roomId,
    });
    attach(snapshot);
    setError("");
  }

  return React.createElement(
    Context.Provider,
    {
      value: {
        party,
        userId,
        name,
        connection,
        error,
        setName: (value) => {
          updateName(value);
          if (user) void AsyncStorage.setItem(`${nameKey}.${user.id}`, value).catch(() => {});
        },
        retry,
        refresh,
        apply,
        create: (mode) => enter("party_create", { p_mode: mode }),
        join: (code) =>
          enter("party_join", { p_code: code.trim().toUpperCase() }),
        joinInvite: async (inviteId) => {
          const displayName = name.trim();
          if (!displayName || displayName.length > 24) {
            throw new Error("Use a display name between 1 and 24 characters.");
          }
          const roomId = await partyRpc<string | null>("party_invite_respond", {
            p_invite_id: inviteId,
            p_accept: true,
            p_name: displayName,
          });
          if (!roomId) throw new Error("The invitation was not accepted.");
          const snapshot = await partyRpc<Party>("party_snapshot", {
            p_room_id: roomId,
          });
          attach(snapshot);
          setUserId(await ensureGuest());
          setError("");
        },
        leave: async () => {
          if (!current.current) return;
          const roomId = current.current;
          await partyRpc("party_leave", { p_room_id: roomId });
          attach(null);
          setError("");
          setConnection("live");
        },
        leaveCurrent: async () => {
          let roomId = current.current;
          if (!roomId) {
            const snapshot = await partyRpc<Party | null>("party_current");
            roomId = snapshot?.id ?? null;
          }
          if (!roomId) {
            attach(null);
            setError("");
            setConnection("live");
            return;
          }
          await partyRpc("party_leave", { p_room_id: roomId });
          attach(null);
          setError("");
          setConnection("live");
        },
        ready: async (value, displayName) => {
          await partyRpc("party_ready", {
            p_room_id: current.current,
            p_ready: value,
            p_name: (displayName ?? name).trim(),
          });
          await refresh();
        },
        settings: async (timer, lives, rounds) => {
          await partyRpc("party_settings", {
            p_room_id: current.current,
            p_timer: timer,
            p_lives: lives,
            p_rounds: rounds,
          });
          await refresh();
        },
        setMode: async (mode) => {
          const snapshot = await partyRpc<Party>("party_set_mode", {
            p_room_id: current.current,
            p_mode: mode,
          });
          apply(snapshot);
        },
        setReviewTime: async (seconds) => {
          await partyRpc("party_review_seconds", { p_room_id: current.current, p_seconds: seconds });
          await refresh();
        },
        setPowerups: async (enabled) => {
          await partyRpc("party_powerups", {
            p_room_id: current.current,
            p_enabled: enabled,
          });
          await refresh();
        },
        setDifficulty: async (difficulty) => {
          await partyRpc("party_difficulty", {
            p_room_id: current.current,
            p_difficulty: difficulty,
          });
          await refresh();
        },
      },
    },
    children,
  );
}

export function useParty() {
  const context = useContext(Context);
  if (!context) throw new Error("Missing party provider");
  return context;
}
