import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ChatHistoryRow } from "./chatMessageHistory.ts";
import { mergeChatMessageRows } from "./chatMessageHistory.ts";

// Per-thread message cache. In-memory for the app session AND persisted per
// user (wiped on sign-out) so re-entering a thread — even on a cold start —
// renders its last known messages instantly while the network refresh merges
// on top. Entries are written only from successful fetches and realtime
// inserts, so a failed load never poisons the cache.
const MAX_CACHED_THREADS = 20;
const MAX_MESSAGES_PER_THREAD = 200;
const STORAGE_KEY = "ajyal.chatThreadCache.v1";

const threadMessages = new Map<string, ChatHistoryRow[]>();
let cacheOwner: string | null = null;
let hydration: Promise<void> | null = null;
let writeTimer: ReturnType<typeof setTimeout> | null = null;

// In the node test runner the AsyncStorage mock may not implement every
// method; storage failures must never break the in-memory cache.
const storage = {
  getItem(key: string): Promise<string | null> {
    try { return Promise.resolve(AsyncStorage.getItem(key)).catch(() => null); } catch { return Promise.resolve(null); }
  },
  setItem(key: string, value: string): Promise<void> {
    try { return Promise.resolve(AsyncStorage.setItem(key, value)).catch(() => undefined); } catch { return Promise.resolve(); }
  },
  removeItem(key: string): Promise<void> {
    try { return Promise.resolve(AsyncStorage.removeItem(key)).catch(() => undefined); } catch { return Promise.resolve(); }
  },
};

function trimCache(): void {
  while (threadMessages.size > MAX_CACHED_THREADS) {
    const oldest = threadMessages.keys().next().value;
    if (oldest === undefined) break;
    threadMessages.delete(oldest);
  }
}

function schedulePersist(): void {
  if (!cacheOwner) return;
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    if (!cacheOwner) return;
    const threads: Record<string, ChatHistoryRow[]> = {};
    threadMessages.forEach((rows, key) => { threads[key] = rows.slice(-MAX_MESSAGES_PER_THREAD); });
    void storage.setItem(STORAGE_KEY, JSON.stringify({ userId: cacheOwner, threads, savedAt: Date.now() }));
  }, 1_000);
}

// Load the persisted threads for this user once. Safe to call on every thread
// open: after the first read it resolves immediately.
export function hydrateChatThreadCache(userId: string): Promise<void> {
  if (cacheOwner === userId && hydration) return hydration;
  cacheOwner = userId;
  if (!hydration) {
    hydration = (async () => {
      try {
        const raw = await storage.getItem(STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as { userId?: string; threads?: Record<string, ChatHistoryRow[]> } | null;
        if (!parsed || parsed.userId !== userId || !parsed.threads || typeof parsed.threads !== "object") return;
        Object.entries(parsed.threads).forEach(([key, rows]) => {
          if (Array.isArray(rows) && rows.length) threadMessages.set(key, rows);
        });
        trimCache();
      } catch {
        // A corrupt cache just means the next network fetch repopulates it.
      }
    })();
  }
  return hydration;
}

export function hasCachedThread(key: string): boolean {
  return threadMessages.has(key);
}

export function getCachedThreadMessages<Row extends ChatHistoryRow>(key: string): Row[] {
  const rows = threadMessages.get(key);
  if (!rows) return [];
  // Refresh recency so the simple FIFO trim evicts the least recently used.
  threadMessages.delete(key);
  threadMessages.set(key, rows);
  return rows as Row[];
}

export function mergeIntoCachedThread<Row extends ChatHistoryRow>(key: string, rows: readonly Row[]): Row[] {
  const merged = mergeChatMessageRows((threadMessages.get(key) as Row[] | undefined) ?? [], rows);
  threadMessages.delete(key);
  threadMessages.set(key, merged);
  trimCache();
  schedulePersist();
  return merged;
}

export function clearCachedThreads(): void {
  threadMessages.clear();
  cacheOwner = null;
  hydration = null;
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  void storage.removeItem(STORAGE_KEY);
}
