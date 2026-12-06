import { supabase } from "./supabase";
import { withTimeout } from "./asyncTimeout";

const AUTH_SESSION_REFRESH_TIMEOUT_MS = 8_000;

type RefreshOutcome = "refreshed" | "rejected" | "unknown";

let refreshPromise: Promise<RefreshOutcome> | null = null;

/**
 * A refresh is only "rejected" when the server definitively refuses the
 * refresh token (HTTP 400/401, e.g. invalid_grant). Timeouts, network
 * failures and 5xx are "unknown": the session may still be valid, so the
 * user must stay signed in.
 */
function refreshSupabaseSessionDetailed(): Promise<RefreshOutcome> {
  if (!supabase) return Promise.resolve("unknown");
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const { data, error } = await withTimeout(
          supabase!.auth.refreshSession(),
          AUTH_SESSION_REFRESH_TIMEOUT_MS,
          "Supabase auth session refresh timed out",
        );
        if (!error && data.session?.access_token) return "refreshed";
        const status = (error as { status?: number } | null)?.status;
        if (status === 400 || status === 401) return "rejected";
        console.warn("[auth] Supabase session refresh failed", error);
        return "unknown";
      } catch (error) {
        console.warn("[auth] Supabase session refresh failed", error);
        return "unknown";
      }
    })().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

export function refreshSupabaseSessionOnce(): Promise<boolean> {
  return refreshSupabaseSessionDetailed().then((outcome) => outcome === "refreshed");
}

export async function recoverSupabaseSessionAfter401(): Promise<boolean> {
  const outcome = await refreshSupabaseSessionDetailed();
  if (outcome === "refreshed") return true;
  if (outcome === "unknown") {
    // Network/server trouble is not proof the session died. Keep the local
    // session; the request fails but the user stays signed in.
    return false;
  }

  // The refresh token is gone or revoked. Clear only this device's local auth
  // state so persisted API caches stop surfacing as stale authenticated data.
  try {
    await supabase?.auth.signOut({ scope: "local" });
  } catch (error) {
    console.warn("[auth] local sign-out after failed refresh failed", error);
  }
  return false;
}
