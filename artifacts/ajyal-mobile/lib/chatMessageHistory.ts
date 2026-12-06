export type ChatHistoryRow = Record<string, unknown>;

type ChatHistoryQueryResult<Row extends ChatHistoryRow> = {
  data: Row[] | null;
  error: unknown | null;
};

export const CHAT_HISTORY_BOOKING_BATCH_SIZE = 30;

export function bookingMessageRealtimeFilters(bookingIds: string[]): string[] {
  return [...new Set(bookingIds.map(String).map((id) => id.trim()).filter(Boolean))]
    .map((bookingId) => `booking_id=eq.${bookingId}`);
}

export const REALTIME_BOOKING_IDS_PER_CHANNEL = 100;
export const REALTIME_MAX_BOOKING_CHANNELS = 5;

/**
 * One postgres_changes filter per booking does not scale: an account with
 * thousands of bookings would join a channel with thousands of filters.
 * Group the ids into a few channels with a hard cap instead. Callers pass
 * bookings newest-first, so live delivery covers the most recent
 * REALTIME_BOOKING_IDS_PER_CHANNEL * REALTIME_MAX_BOOKING_CHANNELS bookings;
 * older threads still update through polling and reloads.
 */
export function bookingMessageRealtimeFilterGroups(bookingIds: string[]): string[][] {
  const unique = [...new Set(bookingIds.map(String).map((id) => id.trim()).filter(Boolean))];
  const groups: string[][] = [];
  for (
    let index = 0;
    index < unique.length && groups.length < REALTIME_MAX_BOOKING_CHANNELS;
    index += REALTIME_BOOKING_IDS_PER_CHANNEL
  ) {
    groups.push(unique.slice(index, index + REALTIME_BOOKING_IDS_PER_CHANNEL));
  }
  return groups;
}

export function mergeChatMessageRows<Row extends ChatHistoryRow>(
  current: readonly Row[],
  incoming: readonly Row[],
): Row[] {
  const byId = new Map<string, Row>();
  const withoutId: Row[] = [];

  for (const row of [...current, ...incoming]) {
    const id = row.id;
    if (id === undefined || id === null || String(id).length === 0) {
      withoutId.push(row);
      continue;
    }
    const key = String(id);
    const previous = byId.get(key);
    byId.set(key, previous ? { ...previous, ...row } as Row : row);
  }

  return [...byId.values(), ...withoutId].sort((a, b) => {
    const aDate = typeof a.created_at === "string" ? Date.parse(a.created_at) : 0;
    const bDate = typeof b.created_at === "string" ? Date.parse(b.created_at) : 0;
    return (Number.isFinite(aDate) ? aDate : 0) - (Number.isFinite(bDate) ? bDate : 0);
  });
}

export async function loadParticipantChatHistory<Row extends ChatHistoryRow>(
  bookingIds: string[],
  fetchBatch: (bookingIdBatch: string[]) => Promise<ChatHistoryQueryResult<Row>>,
): Promise<Row[]> {
  const uniqueBookingIds = [...new Set(bookingIds.map(String).filter(Boolean))];
  const bookingIdBatches: string[][] = [];

  for (let index = 0; index < uniqueBookingIds.length; index += CHAT_HISTORY_BOOKING_BATCH_SIZE) {
    bookingIdBatches.push(uniqueBookingIds.slice(index, index + CHAT_HISTORY_BOOKING_BATCH_SIZE));
  }

  const results = await Promise.all(bookingIdBatches.map(fetchBatch));
  const failedResult = results.find((result) => result.error !== null && result.error !== undefined);
  if (failedResult) throw failedResult.error;

  return results
    .flatMap((result) => result.data ?? [])
    .sort((a, b) => {
      const aDate = typeof a.created_at === "string" ? Date.parse(a.created_at) : 0;
      const bDate = typeof b.created_at === "string" ? Date.parse(b.created_at) : 0;
      return aDate - bDate;
    });
}