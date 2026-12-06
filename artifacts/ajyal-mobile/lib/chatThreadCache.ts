import type { ChatHistoryRow } from "./chatMessageHistory.ts";
import { mergeChatMessageRows } from "./chatMessageHistory.ts";

// In-memory per-thread message cache. It survives screen unmounts for the
// rest of the app session, so re-entering a thread renders its last known
// messages instantly while the network refresh merges on top. Entries are
// written only from successful fetches and realtime inserts, so a failed
// load never poisons the cache.
const MAX_CACHED_THREADS = 20;

const threadMessages = new Map<string, ChatHistoryRow[]>();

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
  while (threadMessages.size > MAX_CACHED_THREADS) {
    const oldest = threadMessages.keys().next().value;
    if (oldest === undefined) break;
    threadMessages.delete(oldest);
  }
  return merged;
}

export function clearCachedThreads(): void {
  threadMessages.clear();
}
