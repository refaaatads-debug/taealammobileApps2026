import { supabase } from "./supabase";
import { withTimeout } from "./asyncTimeout";

const AUTH_SESSION_REFRESH_TIMEOUT_MS = 8_000;

type RefreshOutcome = "refreshed" | "rejected" | "unknown";

let refreshPromise: Promise<RefreshOutcome> | null = null;

const sessionExpiredListeners = new Set<() => void>();

/**
 * Registered by the auth provider. Fired when the server definitively
 * rejects the session (refresh token invalid/revoked). The app must NEVER
 * sign the user out by itself: listeners surface a re-login prompt while
 * all stored data stays put. Only the user's own sign-out tap signs out.
 */
export function onSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

function emitSessionExpired(): void {
  sessionExpiredListeners.forEach((listener) => {
    try {
      listener();
    } catch (error) {
      console.warn("[auth] session-expired listener failed", error);
    }
  });
}

/**
 * A refresh is only "rejected" when the server definitively refuses the
 * refresh token (HTTP 400/401, e.g. invalid_grant). Timeouts, network
 * failures and 5xx are "unknown": the session may still be valid, so the
 * user stays signed in with no prompt at all.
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
  if (outcome === "rejected") {
    // The session is truly dead. Do NOT sign out: keep every byte of local
    // data and let the re-login prompt ask the user what to do.
    emitSessionExpired();
    return false;
  }
  // Network/server trouble is not proof the session died. Keep the session;
  // the request fails but nothing about the user's sign-in changes.
  return false;
}
