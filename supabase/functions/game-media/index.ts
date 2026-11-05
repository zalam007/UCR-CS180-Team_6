// Deploy as game-media with verify_jwt=false. Authentication is checked below.
import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import jpeg from "npm:jpeg-js@0.4.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-cleanup-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});

export function validateJpeg(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.byteLength < 4 || bytes.byteLength > 1048576 || bytes[0] !== 255 || bytes[1] !== 216) {
    throw new Error("Use a JPEG photo no larger than 1 MB.");
  }
  const image = jpeg.decode(bytes, {
    useTArray: true, tolerantDecoding: false,
    maxResolutionInMP: 4, maxMemoryUsageInMB: 64,
  });
  if (!image.width || !image.height || image.width * image.height > 4000000) {
    throw new Error("Invalid photo dimensions.");
  }
  return { width: image.width, height: image.height };
}

export async function handler(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return reply({ error: "Use POST." }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !serviceKey || !publicKey) return reply({ error: "Media function is not configured." }, 503);
    const body = await request.json();
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

    if (body.action === "cleanup") {
      // The unguessable job token is stored in private.game_config, never in Expo.
      const token = request.headers.get("x-cleanup-token");
      if (!token) return reply({ error: "Cleanup authorization required." }, 401);
      const claimed = await admin.rpc("game_cleanup_claim", { p_token: token, p_limit: 100 });
      if (claimed.error) return reply({ error: "Cleanup authorization failed." }, 403);
      let removed = 0;
      let failed = 0;
      for (const path of claimed.data as string[]) {
        // One path per call gives each queue entry its own success/failure outcome.
        const deleted = await admin.storage.from("game-photos").remove([path]);
        const recorded = await admin.rpc("game_cleanup_complete", {
          p_token: token, p_path: path, p_error: deleted.error?.message ?? null,
        });
        if (deleted.error || recorded.error) failed++; else removed++;
      }
      return reply({ removed, failed }, failed ? 207 : 200);
    }

    const authorization = request.headers.get("Authorization") ?? "";
    const token = authorization.replace(/^Bearer\s+/i, "");
    if (!token || token === authorization) return reply({ error: "Sign in first." }, 401);
    const user = createClient(url, publicKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const verified = await user.auth.getUser(token);
    if (verified.error || !verified.data.user) return reply({ error: "Guest session expired. Reconnect and retry." }, 401);

    if (body.action === "validate") {
      if (typeof body.upload_id !== "string") return reply({ error: "Upload ID required." }, 400);
      const info = await user.rpc("game_upload_info", { p_upload_id: body.upload_id });
      if (info.error) return reply({ error: info.error.message }, 400);
      if (info.data.validated) return reply({ valid: true });
      const photo = await admin.storage.from("game-photos").download(info.data.object_path);
      if (photo.error || !photo.data) return reply({ error: "Photo upload is incomplete. Retry submission." }, 400);
      if (photo.data.size > 1048576) return reply({ error: "Photo exceeds 1 MB." }, 400);
      let dimensions: { width: number; height: number };
      try { dimensions = validateJpeg(new Uint8Array(await photo.data.arrayBuffer())); }
      catch { return reply({ error: "The uploaded file is not a supported JPEG image." }, 400); }
      const saved = await admin.rpc("game_upload_validated", {
        p_upload_id: body.upload_id, p_width: dimensions.width, p_height: dimensions.height,
      });
      if (saved.error) return reply({ error: saved.error.message }, 400);
      return reply({ valid: true });
    }

    if (body.action === "urls") {
      if (!Array.isArray(body.entry_ids) || body.entry_ids.length > 40 || body.entry_ids.some((id: unknown) => typeof id !== "string")) {
        return reply({ error: "Invalid media request." }, 400);
      }
      const allowed = await user.rpc("game_media_access", { p_entry_ids: body.entry_ids });
      if (allowed.error) return reply({ error: "Photo access denied." }, 403);
      const photos: Record<string, string> = {};
      for (const entry of allowed.data as { id: string; object_path: string }[]) {
        const signed = await admin.storage.from("game-photos").createSignedUrl(entry.object_path, 60);
        if (!signed.error && signed.data) photos[entry.id] = signed.data.signedUrl;
      }
      return reply({ photos, expires_in: 60 });
    }
    return reply({ error: "Unknown media action." }, 400);
  } catch {
    return reply({ error: "Could not process the media request. Please retry." }, 400);
  }
}

Deno.serve(handler);
