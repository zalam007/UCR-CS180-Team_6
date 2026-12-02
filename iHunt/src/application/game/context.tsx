import React, { createContext, useContext, useState } from "react";
import { useParty } from "../party/context";

const Context = createContext<{
  name: string;
  setName: (name: string) => void;
  haptics: boolean;
  setHaptics: (enabled: boolean) => void;
} | null>(null);

export function GameProvider({ children }: { children: React.ReactNode }) {
  const { name, setName } = useParty();
  const [haptics, setHaptics] = useState(true);
  return (
    <Context.Provider value={{ name, setName, haptics, setHaptics }}>
      {children}
    </Context.Provider>
  );
}

export function useGame() {
  const context = useContext(Context);
  if (!context) throw Error("Missing provider");
  return context;
}
