import type { Session, User } from "@supabase/supabase-js";
import * as Linking from "expo-linking";
import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
} from "react";
import { Platform } from "react-native";
import { supabase } from "../infrastructure/supabase/client";

export type SignUpResult = {
  user: User | null;
  session: Session | null;
  needsEmailConfirmation: boolean;
  upgradedAnonymous: boolean;
};

type AuthContextValue = {
  user: User | null;
  session: Session | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<User>;
  signUp: (
    email: string,
    password: string,
    displayName: string
  ) => Promise<SignUpResult>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
};

const Context = createContext<AuthContextValue | null>(null);

function client() {
  if (!supabase) {
    throw new Error(
      "Supabase is not configured. Check your .env.local file."
    );
  }

  return supabase;
}

function normalizedEmail(email: string) {
  return email.trim().toLowerCase();
}

function validateCredentials(email: string, password: string) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail(email))) {
    throw new Error("Enter a valid email address.");
  }

  if (password.length < 8) {
    throw new Error("Use at least 8 characters for your password.");
  }
}

function passwordResetRedirectUrl() {
  if (Platform.OS === "web" && typeof window !== "undefined") {
    return `${window.location.origin}/reset-password`;
  }

  return Linking.createURL("reset-password");
}

export function authError(error: unknown): string {
  const message =
    error && typeof error === "object" && "message" in error
      ? String(error.message)
      : error instanceof Error
        ? error.message
        : "Authentication failed. Please try again.";

  if (/invalid login credentials/i.test(message)) {
    return "Incorrect email or password.";
  }

  if (/email not confirmed/i.test(message)) {
    return "Confirm your email address before signing in.";
  }

  if (/user already registered|already been registered|email.*already/i.test(
    message
  )) {
    return "An account with this email already exists.";
  }

  if (/password.*(at least|characters|weak)/i.test(message)) {
    return "Use a stronger password with at least 8 characters.";
  }

  return message;
}

export function AuthProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(() => Boolean(supabase));

  useEffect(() => {
    if (!supabase) return;

    let mounted = true;
    const authClient = supabase;

    void authClient.auth.getSession().then(({ data, error }) => {
      if (!mounted) return;

      setSession(error ? null : data.session);
      setLoading(false);
    });

    const {
      data: { subscription },
    } = authClient.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;

      setSession(nextSession);
      setLoading(false);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    validateCredentials(email, password);

    const { data, error } = await client().auth.signInWithPassword({
      email: normalizedEmail(email),
      password,
    });

    if (error) {
      throw new Error(authError(error));
    }

    if (!data.user) {
      throw new Error("Supabase did not return a user.");
    }

    return data.user;
  }, []);

  const signUp = useCallback(
    async (
      email: string,
      password: string,
      displayName: string
    ): Promise<SignUpResult> => {
      validateCredentials(email, password);

      const cleanName = displayName.trim();

      if (!cleanName) {
        throw new Error("Enter your display name.");
      }

      if (cleanName.length > 24) {
        throw new Error("Keep your display name under 25 characters.");
      }

      const authClient = client();

      const { data: sessionData, error: sessionError } =
        await authClient.auth.getSession();

      if (sessionError) {
        throw new Error(authError(sessionError));
      }

      const currentUser = sessionData.session?.user;

      const isAnonymous = Boolean(
        currentUser &&
          (currentUser as User & { is_anonymous?: boolean }).is_anonymous
      );

      if (isAnonymous) {
        const { data, error } = await authClient.auth.updateUser({
          email: normalizedEmail(email),
          password,
          data: {
            display_name: cleanName,
          },
        });

        if (error) {
          throw new Error(authError(error));
        }

        const { data: refreshedSession } =
          await authClient.auth.getSession();

        return {
          user: data.user,
          session: refreshedSession.session,
          needsEmailConfirmation: Boolean(
            data.user.email && !data.user.email_confirmed_at
          ),
          upgradedAnonymous: true,
        };
      }

      const { data, error } = await authClient.auth.signUp({
        email: normalizedEmail(email),
        password,
        options: {
          data: {
            display_name: cleanName,
          },
        },
      });

      if (error) {
        throw new Error(authError(error));
      }

      return {
        user: data.user,
        session: data.session,
        needsEmailConfirmation: !data.session,
        upgradedAnonymous: false,
      };
    },
    []
  );

  const signOut = useCallback(async () => {
    const { error } = await client().auth.signOut();

    if (error) {
      throw new Error(authError(error));
    }
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    const cleanEmail = normalizedEmail(email);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error("Enter a valid email address.");
    }

    const { error } = await client().auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: passwordResetRedirectUrl(),
    });

    if (error) {
      throw new Error(authError(error));
    }
  }, []);

  const value = useMemo(
    () => ({
      user: session?.user ?? null,
      session,
      loading,
      signIn,
      signUp,
      signOut,
      resetPassword,
    }),
    [loading, resetPassword, session, signIn, signOut, signUp]
  );

  return (
    <Context.Provider value={value}>
      {children}
    </Context.Provider>
  );
}

export function useAuth() {
  const context = useContext(Context);

  if (!context) {
    throw new Error("Missing AuthProvider");
  }

  return context;
}