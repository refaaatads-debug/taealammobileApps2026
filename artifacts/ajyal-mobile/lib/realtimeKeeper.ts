import { AppState } from "react-native";
import { supabase } from "./supabase";
import { noteNetworkSuccess } from "./networkStatus";

let started = false;

/**
 * Keeps the realtime socket healthy:
 * - re-applies the user's access token to realtime after every token refresh,
 *   so row-level-security events keep flowing;
 * - reconnects the socket when the app returns to the foreground.
 */
export function startRealtimeKeeper(): void {
  const client = supabase;
  if (!client || started) return;
  started = true;
  // A live realtime socket proves the network path works. Health probes use
  // plain fetch and can keep failing through a half-open connection pool even
  // while the websocket is connected, so a connected socket clears the offline
  // banner instead of waiting for the next probe.
  setInterval(() => {
    try {
      if (client.realtime.isConnected()) noteNetworkSuccess();
    } catch {
      // socket not initialized yet; ignore
    }
  }, 5_000);
  client.auth.onAuthStateChange((event, session) => {
    if ((event === "TOKEN_REFRESHED" || event === "SIGNED_IN") && session?.access_token) {
      void client.realtime.setAuth(session.access_token);
    }
  });
  AppState.addEventListener("change", (state) => {
    if (state !== "active") return;
    try {
      if (!client.realtime.isConnected()) client.realtime.connect();
    } catch (error) {
      console.warn("[realtime] reconnect failed:", error instanceof Error ? error.message : error);
    }
  });
  // The socket can drop while the app stays in the foreground (network blip,
  // server restart). Nudge a reconnect periodically; realtime-js rejoins the
  // registered channels after the socket is back.
  setInterval(() => {
    try {
      if (!client.realtime.isConnected()) client.realtime.connect();
    } catch (error) {
      console.warn("[realtime] periodic reconnect failed:", error instanceof Error ? error.message : error);
    }
  }, 30_000);
}
