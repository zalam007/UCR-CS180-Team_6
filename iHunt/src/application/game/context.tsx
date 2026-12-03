import React, { createContext, useContext, useEffect, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useAuth } from "../../auth/context";
import { useParty } from "../party/context";

const Context = createContext<{
  name: string;
  setName: (name: string) => void;
  bio: string;
  photo: string | null;
  saveBio: (bio: string) => Promise<void>;
  savePhoto: (photo: string | null) => Promise<void>;
  haptics: boolean;
  setHaptics: (enabled: boolean) => void;
} | null>(null);

export function GameProvider({ children }: { children: React.ReactNode }) {
  const { name, setName } = useParty();
  const { user } = useAuth();
  const key = `ihunt.profile.${user?.id ?? "local"}`;
  const [profile, setProfile] = useState<{ key: string; bio: string; photo: string | null }>({
    key, bio: "Always up for an adventure", photo: null,
  });
  const current = profile.key === key ? profile : { key, bio: "Always up for an adventure", photo: null };
  useEffect(() => {
    let cancelled = false;
    void AsyncStorage.getItem(key).then((value) => {
      if (cancelled) return;
      const data = value ? JSON.parse(value) : {};
      setProfile({ key, bio: typeof data.bio === "string" ? data.bio : "Always up for an adventure", photo: typeof data.photo === "string" ? data.photo : null });
    }).catch(() => { if (!cancelled) setProfile({ key, bio: "Always up for an adventure", photo: null }); });
    return () => { cancelled = true; };
  }, [key]);
  async function saveProfile(bio: string, photo: string | null) {
    await AsyncStorage.setItem(key, JSON.stringify({ bio, photo }));
    setProfile({ key, bio, photo });
  }
  const [haptics, setHaptics] = useState(true);
  return (
    <Context.Provider value={{ name, setName, bio: current.bio, photo: current.photo, saveBio: (bio) => saveProfile(bio, current.photo), savePhoto: (photo) => saveProfile(current.bio, photo), haptics, setHaptics }}>
      {children}
    </Context.Provider>
  );
}

export function useGame() {
  const context = useContext(Context);
  if (!context) throw Error("Missing provider");
  return context;
}
