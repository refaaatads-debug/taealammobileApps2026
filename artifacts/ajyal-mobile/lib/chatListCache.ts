import AsyncStorage from "@react-native-async-storage/async-storage";

type Row = Record<string, any>;

export type ChatListSnapshot = {
  userId: string;
  bookings: Row[];
  profiles: Row[];
  messages: Row[];
  savedAt: number;
};

// Conversation-list snapshot (bookings + participant profiles + recent
// messages) so the list renders with real names instantly on cold start and
// on tab revisits, while the network refresh revalidates in the background.
// Per user, kept at most 7 days, wiped on sign-out. In-memory copy keeps
// reads synchronous after the first hydration.
const STORAGE_KEY = "ajyal.chatListSnapshot.v1";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_MESSAGES = 400;

let memorySnapshot: ChatListSnapshot | null = null;
let hydration: Promise<ChatListSnapshot | null> | null = null;
let writeTimer: ReturnType<typeof setTimeout> | null = null;

export async function readChatListSnapshot(userId: string): Promise<ChatListSnapshot | null> {
  if (memorySnapshot && memorySnapshot.userId === userId && Date.now() - memorySnapshot.savedAt <= MAX_AGE_MS) {
    return memorySnapshot;
  }
  if (!hydration) {
    hydration = (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as ChatListSnapshot;
        if (!parsed || typeof parsed.userId !== "string" || !Array.isArray(parsed.bookings)) return null;
        if (Date.now() - (parsed.savedAt ?? 0) > MAX_AGE_MS) return null;
        memorySnapshot = parsed;
        return parsed;
      } catch {
        return null;
      }
    })();
  }
  const snapshot = await hydration;
  return snapshot && snapshot.userId === userId ? snapshot : null;
}

export function peekChatListSnapshot(userId: string): ChatListSnapshot | null {
  return memorySnapshot && memorySnapshot.userId === userId ? memorySnapshot : null;
}

export function writeChatListSnapshot(userId: string, data: { bookings: Row[]; profiles: Row[]; messages: Row[] }): void {
  memorySnapshot = {
    userId,
    bookings: data.bookings,
    profiles: data.profiles,
    messages: data.messages.slice(-MAX_MESSAGES),
    savedAt: Date.now(),
  };
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    const snapshot = memorySnapshot;
    if (!snapshot) return;
    void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot)).catch(() => undefined);
  }, 1_000);
}

export function clearChatListSnapshot(): void {
  memorySnapshot = null;
  hydration = null;
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  void AsyncStorage.removeItem(STORAGE_KEY).catch(() => undefined);
}
