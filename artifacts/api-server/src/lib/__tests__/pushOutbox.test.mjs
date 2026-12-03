import assert from "node:assert/strict";
import test from "node:test";
import {
  dispatchPushOutboxEvent,
  buildPlatformNotification,
  sendLegacyPlatformNotification,
  isCallEventCurrent,
  retryDelaySeconds,
  startupInspectionRetryDelayMs,
} from "../pushOutbox.ts";

test("incoming-call outbox events are ignored after timeout or status change", () => {
  const now = Date.parse("2026-10-05T12:00:00Z");
  assert.equal(isCallEventCurrent("incoming_call", "ringing", "2026-10-05T12:00:30Z", now), true);
  assert.equal(isCallEventCurrent("incoming_call", "ringing", "2026-10-05T11:59:59Z", now), false);
  assert.equal(isCallEventCurrent("incoming_call", "ended", null, now), false);
});

test("call status pushes are valid only for matching lifecycle states", () => {
  assert.equal(isCallEventCurrent("call_accepted", "connecting", null), true);
  assert.equal(isCallEventCurrent("call_accepted", "ended", null), false);
  assert.equal(isCallEventCurrent("call_ended", "rejected", null), true);
  assert.equal(isCallEventCurrent("call_ended", "ringing", null), false);
});

test("outbox retries use bounded exponential-like delays", () => {
  assert.equal(retryDelaySeconds(1), 2);
  assert.equal(retryDelaySeconds(2), 5);
  assert.equal(retryDelaySeconds(8), 600);
  assert.equal(retryDelaySeconds(20), 600);
});

test("startup inspection retries use capped exponential backoff", () => {
  assert.equal(startupInspectionRetryDelayMs(1), 5_000);
  assert.equal(startupInspectionRetryDelayMs(2), 10_000);
  assert.equal(startupInspectionRetryDelayMs(3), 20_000);
  assert.equal(startupInspectionRetryDelayMs(4), 40_000);
  assert.equal(startupInspectionRetryDelayMs(5), 60_000);
  assert.equal(startupInspectionRetryDelayMs(20), 60_000);
});

test("outbox dispatch routes one chat event through its stable message identity", async () => {
  let captured = null;
  const result = await dispatchPushOutboxEvent({
    event_key: "chat-message:message-1",
    event_type: "chat_message",
    payload: {
      messageId: "message-1",
      bookingId: "booking-1",
      recipientId: "recipient-1",
      kind: "file",
    },
  }, {
    sendMessage: async (recipientId, notification) => {
      captured = { recipientId, notification };
      return true;
    },
    sendCall: async () => {
      throw new Error("chat events must not use the call sender");
    },
  });

  assert.equal(result, true);
  assert.equal(captured.recipientId, "recipient-1");
  assert.equal(captured.notification.data.eventId, "chat-message:message-1");
  assert.equal(captured.notification.body, "لديك مرفق جديد في المحادثة.");
});

test("session reminder events go to both roles with booking details", async () => {
  let captured = null;
  const result = await dispatchPushOutboxEvent({
    event_key: "session-reminder:booking-1:student-1:1791306000000",
    event_type: "session_reminder",
    payload: {
      bookingId: "booking-1",
      recipientId: "student-1",
      recipientRole: "student",
      subjectName: "الرياضيات",
      scheduledAt: "2026-10-06T10:00:00.000Z",
    },
  }, {
    sendMessage: async (recipientId, notification) => {
      captured = { recipientId, notification };
      return true;
    },
    sendCall: async () => {
      throw new Error("session reminders must not use the call sender");
    },
  });

  assert.equal(result, true);
  assert.equal(captured.recipientId, "student-1");
  assert.equal(captured.notification.data.type, "session_reminder");
  assert.equal(captured.notification.data.bookingId, "booking-1");
  assert.equal(captured.notification.data.route, "/bookings");
  assert.match(captured.notification.body, /الرياضيات/);
  assert.match(captured.notification.body, /الساعة/);
});

test("platform notification rows become background push alerts with stable identity", async () => {
  const eventKey = "platform-notification:notification-1";
  const built = buildPlatformNotification(eventKey, {
    notificationId: "notification-1",
    recipientId: "recipient-1",
    title: "إشعار من الإدارة",
    body: "تم تحديث سياسة المنصة.",
    type: "admin_announcement",
    image_url: "https://cdn.example.com/notices/platform-update.jpg",
  });

  assert.deepEqual(built, {
    recipientId: "recipient-1",
    notification: {
      title: "إشعار من الإدارة",
      body: "تم تحديث سياسة المنصة.",
      richContent: { image: "https://cdn.example.com/notices/platform-update.jpg" },
      data: {
        type: "admin_announcement",
        notificationId: "notification-1",
        eventId: eventKey,
        imageUrl: "https://cdn.example.com/notices/platform-update.jpg",
      },
    },
  });
  assert.equal(buildPlatformNotification(eventKey, {
    notificationId: "notification-2",
    recipientId: "recipient-1",
    title: "تنبيه",
  }), null);

  let captured = null;
  const result = await dispatchPushOutboxEvent({
    event_key: eventKey,
    event_type: "platform_notification",
    payload: {
      notificationId: "notification-1",
      recipientId: "recipient-1",
      title: "طلب حجز جديد",
      body: "لديك طلب حجز جديد.",
      type: "booking_request",
    },
  }, {
    sendMessage: async (recipientId, notification) => {
      captured = { recipientId, notification };
      return true;
    },
    sendCall: async () => {
      throw new Error("platform notifications must not use the call sender");
    },
  });

  assert.equal(result, true);
  assert.equal(captured.recipientId, "recipient-1");
  assert.equal(captured.notification.data.notificationId, "notification-1");
  assert.equal(captured.notification.data.type, "booking_request");
});

test("support reply pushes carry their ticket ID without attaching ticket IDs to platform announcements", () => {
  const support = buildPlatformNotification("platform-notification:support-1", {
    notificationId: "support-1",
    recipientId: "recipient-1",
    title: "رد فريق الدعم",
    body: "تم الرد على طلبك.",
    type: "support_reply",
    metadata: { ticket_id: "ticket-42" },
  });
  assert.equal(support.notification.data.supportTicketId, "ticket-42");

  const announcement = buildPlatformNotification("platform-notification:announcement-1", {
    notificationId: "announcement-1",
    recipientId: "recipient-1",
    title: "إعلان",
    body: "تحديث جديد.",
    type: "admin_announcement",
    metadata: { ticket_id: "not-a-support-ticket" },
  });
  assert.equal("supportTicketId" in announcement.notification.data, false);
});

test("legacy direct notification delivery is skipped when its row is already in the durable outbox", async () => {
  let directAttempts = 0;
  let checkedId = null;
  const delivered = await sendLegacyPlatformNotification(
    "notification-1",
    async () => {
      directAttempts += 1;
      return true;
    },
    async (notificationId) => {
      checkedId = notificationId;
      return true;
    },
  );

  assert.equal(delivered, true);
  assert.equal(checkedId, "notification-1");
  assert.equal(directAttempts, 0);
});

test("legacy direct notification delivery falls back when no outbox event exists", async () => {
  let directAttempts = 0;
  const delivered = await sendLegacyPlatformNotification(
    "notification-2",
    async () => {
      directAttempts += 1;
      return true;
    },
    async () => false,
  );

  assert.equal(delivered, true);
  assert.equal(directAttempts, 1);
});

test("legacy direct notification delivery falls back when outbox status is unavailable", async () => {
  let directAttempts = 0;
  const delivered = await sendLegacyPlatformNotification(
    "notification-3",
    async () => {
      directAttempts += 1;
      return true;
    },
    async () => null,
  );

  assert.equal(delivered, true);
  assert.equal(directAttempts, 1);
});

test("malformed outbox events are skipped without attempting provider delivery", async () => {
  let calls = 0;
  const result = await dispatchPushOutboxEvent({
    event_key: "internal-call:call-1:incoming",
    event_type: "incoming_call",
    payload: { callId: "call-1" },
  }, {
    sendMessage: async () => {
      calls += 1;
      return true;
    },
    sendCall: async () => {
      calls += 1;
      return true;
    },
  });

  assert.equal(result, "skip");
  assert.equal(calls, 0);
});

test("admin image file_url becomes top-level Expo richContent and data imageUrl", () => {
  const url = "https://ajyalalmaerifa.com/storage/v1/object/public/site-assets/notifications/example.png";
  const message = buildPlatformNotification("platform-notification:preview", {recipientId:"user",notificationId:"preview",title:"Notice",body:"Body",type:"admin_broadcast",file_url:url});
  assert.deepEqual(message.notification.richContent,{image:url});
  assert.equal(message.notification.data.imageUrl,url);
  const pdf = buildPlatformNotification("platform-notification:preview", {recipientId:"user",notificationId:"preview",title:"Notice",body:"Body",type:"admin_broadcast",file_url:url.replace(".png",".pdf")});
  assert.equal(pdf.notification.richContent,undefined);
  assert.equal(pdf.notification.data.imageUrl,undefined);
});
