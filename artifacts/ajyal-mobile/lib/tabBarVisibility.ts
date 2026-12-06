import { useSyncExternalStore } from "react";

// Shared tab-bar visibility. The chat thread is internal state of the
// messages tab screen, not a route, so the tab bar cannot see it; a screen
// that wants the bar hidden (the open chat thread) sets this flag and the
// custom tab bar renders nothing while it is set.
let hidden = false;
const listeners = new Set<() => void>();

export function setTabBarHidden(next: boolean): void {
  if (hidden === next) return;
  hidden = next;
  listeners.forEach((listener) => listener());
}

export function isTabBarHidden(): boolean {
  return hidden;
}

export function subscribeToTabBarVisibility(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTabBarHidden(): boolean {
  return useSyncExternalStore(subscribeToTabBarVisibility, isTabBarHidden);
}
