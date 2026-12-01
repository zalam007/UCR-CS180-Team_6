import * as Linking from "expo-linking";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import {
    KeyboardAvoidingView,
    Platform,
    SafeAreaView,
    ScrollView,
    StyleSheet,
    Text,
} from "react-native";
import { authError } from "../auth/context";
import { supabase } from "../infrastructure/supabase/client";
import { Body, Button, Field, Title } from "../presentation/ui/components";
import { C, F } from "../presentation/ui/theme";

function tokenParams(url: string | null) {
  if (!url) return new URLSearchParams();

  const query = url.includes("?")
    ? url.slice(url.indexOf("?") + 1).split("#")[0]
    : "";

  const hash = url.includes("#")
    ? url.slice(url.indexOf("#") + 1)
    : "";

  return new URLSearchParams(`${query}&${hash}`);
}

async function restoreSession(url: string | null) {
  if (!supabase) {
    throw new Error("Supabase is not configured.");
  }

  const params = tokenParams(url);
  const accessToken = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  const code = params.get("code");

  if (accessToken && refreshToken) {
    const { error } = await supabase.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });

    if (error) throw error;
    return;
  }

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (error) throw error;
    return;
  }

  const { data, error } = await supabase.auth.getSession();

  if (error) throw error;

  if (!data.session) {
    throw new Error(
      "This password-reset link is missing or expired. Request a new one."
    );
  }
}

export default function ResetPasswordScreen() {
  const url = Linking.useURL();

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;

    void restoreSession(url)
      .then(() => {
        if (!cancelled) {
          setLoading(false);
        }
      })
      .catch((reason) => {
        if (!cancelled) {
          setError(authError(reason));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [url]);

  async function updatePassword() {
    if (password.length < 8) {
      setError("Use at least 8 characters for your password.");
      return;
    }

    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    if (!supabase) {
      setError("Supabase is not configured.");
      return;
    }

    setBusy(true);
    setError("");

    const { error: updateError } = await supabase.auth.updateUser({
      password,
    });

    if (updateError) {
      setError(authError(updateError));
    } else {
      setMessage("Your password was updated successfully.");

      setTimeout(() => {
        router.replace("/");
      }, 1200);
    }

    setBusy(false);
  }

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView
        style={styles.keyboard}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView contentContainerStyle={styles.content}>
          <Title>Reset your password</Title>

          {loading ? (
            <Body>Checking your reset link…</Body>
          ) : (
            <>
              <Body>Choose a new password for your iHunt account.</Body>

              <Field
                label="NEW PASSWORD"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                placeholder="At least 8 characters"
              />

              <Field
                label="CONFIRM PASSWORD"
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                secureTextEntry
                placeholder="Enter it again"
              />

              {error && <Text style={styles.error}>{error}</Text>}
              {message && <Text style={styles.message}>{message}</Text>}

              <Button
                title="Update password"
                loading={busy}
                onPress={() => void updatePassword()}
              />
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: C.cream,
  },
  keyboard: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    justifyContent: "center",
    gap: 18,
    padding: 24,
  },
  error: {
    color: C.error,
    fontFamily: F.body,
    lineHeight: 20,
  },
  message: {
    color: C.green,
    fontFamily: F.body,
    lineHeight: 20,
  },
});