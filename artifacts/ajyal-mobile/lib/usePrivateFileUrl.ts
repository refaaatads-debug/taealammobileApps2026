import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useAuth } from "./auth";
import { supabase, supabaseUrl } from "./supabase";
import {
  createPrivateFileRequestGate,
  PRIVATE_FILE_REFRESH_MS,
  PRIVATE_FILE_TTL_SECONDS,
  signPrivateFile,
} from "./privateFiles";

// A signed URL stays usable for PRIVATE_FILE_TTL_SECONDS. Keep showing it until
// shortly before that, so re-signing in the background never flips the UI back to
// "loading".
const URL_SAFETY_MARGIN_MS = 20_000;
const RESIGN_WHEN_LEFT_MS = 60_000;
const SIGN_RETRIES = 2;

type Result = {
  baseKey: string;
  url: string | null;
  status: "loading" | "ready" | "error";
  signedAt: number;
};

const EMPTY: Result = { baseKey: "", url: null, status: "loading", signedAt: 0 };

// Module-level signed-URL cache keyed by owner+file+bucket. Scrolling a
// message out and back in (or reopening a thread) remounts the hook; without
// this cache every remount re-signs and the attachment flashes back to
// "loading" even though the previous URL is still valid.
const urlCache = new Map<string, { url: string; signedAt: number }>();

function cacheKeyFor(owner: string, value: string, bucket: string): string {
  return JSON.stringify([owner, value, bucket]);
}

function cachedUrl(owner: string, value: string, bucket: string): { url: string; signedAt: number } | null {
  const entry = urlCache.get(cacheKeyFor(owner, value, bucket));
  if (!entry) return null;
  if (Date.now() >= entry.signedAt + PRIVATE_FILE_TTL_SECONDS * 1000 - URL_SAFETY_MARGIN_MS) return null;
  return entry;
}

function validUntil(result: Result) {
  return result.signedAt + PRIVATE_FILE_TTL_SECONDS * 1000 - URL_SAFETY_MARGIN_MS;
}

export function usePrivateFileUrl(value: string, bucket: string) {
  const { user } = useAuth();
  const owner = user?.id ?? "";
  const [attempt, setAttempt] = useState(0);
  const [resetCount, setResetCount] = useState(0);
  const gate = useRef(createPrivateFileRequestGate()).current;
  const [result, setResult] = useState<Result>(EMPTY);
  const resultRef = useRef<Result>(EMPTY);
  resultRef.current = result;
  // The URL depends only on who is signed in, which file and which bucket.
  // Token refreshes and foreground events must not change this key.
  const baseKey = JSON.stringify([owner, value, bucket, resetCount]);

  // Only a real change of identity invalidates URLs: sign-out or a user update.
  // TOKEN_REFRESHED / INITIAL_SESSION / SIGNED_IN of the same user are ignored.
  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      gate.invalidate();
      setResult(EMPTY);
      setResetCount((current) => current + 1);
    });
    return () => data.subscription.unsubscribe();
  }, [gate]);

  // Re-sign when the app returns to the foreground only if the current URL is
  // close to expiry.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      const current = resultRef.current;
      if (current.status !== "ready" || validUntil(current) - Date.now() < RESIGN_WHEN_LEFT_MS) {
        setAttempt((n) => n + 1);
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const request = gate.begin();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const previous = resultRef.current;
    const hasUsableUrl = previous.baseKey === baseKey && previous.status === "ready" && Date.now() < validUntil(previous);
    // Keep the URL that is already on screen while a new one is requested,
    // and seed instantly from the module cache when we have a live one.
    if (!hasUsableUrl) {
      const cached = cachedUrl(owner, value, bucket);
      if (cached) setResult({ baseKey, url: cached.url, status: "ready", signedAt: cached.signedAt });
      else setResult({ baseKey, url: null, status: "loading", signedAt: 0 });
    }

    if (!owner || !value) {
      setResult({ baseKey, url: null, status: "error", signedAt: 0 });
      return () => { gate.invalidate(); };
    }

    // Hard bound: signing retries with per-step deadlines can still take ~90s on a
    // dead network, which reads as "stuck loading". Guarantee a terminal state.
    const watchdog = setTimeout(() => {
      if (!gate.isCurrent(request)) return;
      const current = resultRef.current;
      if (current.baseKey === baseKey && current.status === "loading") {
        setResult({ baseKey, url: null, status: "error", signedAt: 0 });
      }
    }, 30_000);

    const sign = (retriesLeft: number) => {
      const requestedAt = Date.now();
      signPrivateFile(supabase, value, bucket, supabaseUrl).then((url) => {
        urlCache.set(cacheKeyFor(owner, value, bucket), { url, signedAt: requestedAt });
        if (!gate.isCurrent(request)) return;
        setResult({ baseKey, url, status: "ready", signedAt: requestedAt });
        timer = setTimeout(() => setAttempt((n) => n + 1), Math.max(1_000, PRIVATE_FILE_REFRESH_MS - (Date.now() - requestedAt)));
      }).catch(() => {
        if (!gate.isCurrent(request)) return;
        if (retriesLeft > 0) {
          retryTimer = setTimeout(() => sign(retriesLeft - 1), 1_000);
          return;
        }
        const current = resultRef.current;
        // A failed background re-sign must not break a URL that still works.
        if (current.baseKey === baseKey && current.status === "ready" && Date.now() < validUntil(current)) return;
        setResult({ baseKey, url: null, status: "error", signedAt: 0 });
      });
    };
    sign(SIGN_RETRIES);

    return () => {
      gate.invalidate();
      clearTimeout(watchdog);
      if (timer) clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [baseKey, attempt, owner, value, bucket, gate]);

  // owner only gates signing, never display: while the auth user is unresolved
  // the effect already recorded an error, and showing it beats an endless spinner.
  const visible = result.baseKey === baseKey
    && (result.status !== "ready" || Date.now() < validUntil(result));
  const displayStatus = visible ? result.status : ("loading" as const);

  // Display-level guarantee: ANY state that renders as "loading" resolves to a
  // retryable error within 30s, no matter which path produced it (sign chain,
  // expired cached URL, unresolved auth). A later successful sign still wins.
  useEffect(() => {
    if (displayStatus !== "loading") return undefined;
    const displayWatchdog = setTimeout(() => {
      setResult({ baseKey, url: null, status: "error", signedAt: 0 });
    }, 30_000);
    return () => clearTimeout(displayWatchdog);
  }, [displayStatus, baseKey]);

  return {
    status: displayStatus,
    url: visible ? result.url : null,
    retry: () => { gate.invalidate(); setAttempt((current) => current + 1); },
  };
}
