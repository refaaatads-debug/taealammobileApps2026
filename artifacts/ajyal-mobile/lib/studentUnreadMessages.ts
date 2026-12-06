import type { SupabaseClient } from "@supabase/supabase-js";

const BOOKING_ID_BATCH_SIZE = 30;

export async function getStudentUnreadChatMessageCount(
  client: SupabaseClient | null,
  userId: string,
  readMessageIds: ReadonlySet<string>,
): Promise<number> {
  if (!client) throw new Error("Chat inbox is unavailable.");

  const bookingsResult = await client
    .from("bookings")
    .select("id")
    .eq("student_id", userId);
  if (bookingsResult.error) throw bookingsResult.error;

  const bookingIds = [...new Set(
    (bookingsResult.data ?? [])
      .map((booking) => booking.id)
      .filter((id): id is string => typeof id === "string" && Boolean(id)),
  )];
  if (!bookingIds.length) return 0;

  // Batch the in-list (one long URL comes back as a 502) but fire the batches
  // in parallel: serialized rounds made the unread count the slowest query on
  // the home screen. The server-side neq keeps the student's own messages out
  // of the payload.
  const batches: string[][] = [];
  for (let offset = 0; offset < bookingIds.length; offset += BOOKING_ID_BATCH_SIZE) {
    batches.push(bookingIds.slice(offset, offset + BOOKING_ID_BATCH_SIZE));
  }
  const batchResults = await Promise.all(
    batches.map((batch) =>
      client
        .from("chat_messages")
        .select("id,sender_id")
        .in("booking_id", batch)
        .neq("sender_id", userId),
    ),
  );
  const failedBatch = batchResults.find((result) => result.error);
  if (failedBatch?.error) throw failedBatch.error;

  let unreadCount = 0;
  for (const result of batchResults) {
    for (const message of result.data ?? []) {
      if (
        message.sender_id !== userId &&
        typeof message.id === "string" &&
        !readMessageIds.has(message.id)
      ) {
        unreadCount += 1;
      }
    }
  }

  return unreadCount;
}