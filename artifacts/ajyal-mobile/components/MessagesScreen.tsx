import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Alert,
  FlatList,
  Keyboard,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { BlurHashImage } from "@/components/BlurHashImage";
import * as WebBrowser from "expo-web-browser";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useChatReceipts } from "@/lib/chatReceipts";
import { usePeerOnline } from "@/lib/presence";
import { useColors } from "@/hooks/useColors";
import { useAuth } from "@/lib/auth";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase, supabaseUrl } from "@/lib/supabase";
import { signPrivateFile } from "@/lib/privateFiles";
import { usePrivateFileUrl } from "@/lib/usePrivateFileUrl";
import { blockUser, loadBlockedUserIds, reportMessage, unblockUser, type ReportReason } from "@/lib/chatSafety";
import { BRAND_ICON, EmptyState, Icon, Screen } from "@/components/AjyalUI";
import { customFetch } from "@workspace/api-client-react";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { MaskedPhoneCallModal } from "@/components/MaskedPhoneCallModal";
import { useAjyal } from "@/hooks/useAjyal";
import { useInternalCall } from "@/contexts/InternalCallContext";
import { getReadChatMessageIds, markChatMessagesRead, subscribeToChatReadState } from "@/lib/localChatReadState";
import { aggregateStudentBalance } from "@/lib/studentBalance";
import {
  bookingMessageRealtimeFilterGroups,
  loadParticipantChatHistory,
  mergeChatMessageRows,
} from "@/lib/chatMessageHistory";
import { setActiveChatBookingIds } from "@/lib/activeChatNotifications";
import { withTimeout } from "@/lib/asyncTimeout";
import { getCachedThreadMessages, hasCachedThread, hydrateChatThreadCache, mergeIntoCachedThread } from "@/lib/chatThreadCache";
import { readChatListSnapshot, peekChatListSnapshot, writeChatListSnapshot } from "@/lib/chatListCache";
import { setTabBarHidden } from "@/lib/tabBarVisibility";

type Row = Record<string, any>;
const POSTGREST_IN_BATCH_SIZE = 30;
const MESSAGE_END_THRESHOLD = 96;

type Participant = {
  id: string;
  participantId: string;
  name: string;
  /** True while the profile lookup is still pending: the row shows a skeleton instead of the placeholder name. */
  namePending?: boolean;
  roleLabel: string;
  avatar: string;
  avatarUrl?: string | null;
  bookingId: string;
  subject: string;
  scheduledAt: string;
  bookingStatus: string;
  sessionStatus: string;
  bookingIds: string[];
  latestMessage?: Row;
  unreadCount: number;
};

function instantSessionError(message: string): Error {
  return new Error(message);
}

async function createInstantSession({
  userId,
  participantId,
  participantName,
}: {
  userId: string;
  participantId: string;
  participantName: string;
}) {
  if (!supabase) throw instantSessionError("تعذر الاتصال بالمنصة.");
  const now = new Date().toISOString();
  const { data: activeSessions, error: activeError } = await supabase
    .from("bookings")
    .select("id, session_status")
    .eq("student_id", userId)
    .in("session_status", ["waiting_acceptance", "in_progress"])
    .neq("teacher_id", participantId)
    .limit(1);
  if (activeError) throw activeError;
  if (activeSessions?.length) {
    const active = activeSessions[0];
    throw instantSessionError(
      active.session_status === "in_progress"
        ? "لديك جلسة جارية الآن، لا يمكنك بدء جلسة فورية جديدة."
        : "لديك طلب جلسة فورية في انتظار القبول. أنهه أولاً ثم حاول مرة أخرى.",
    );
  }

  await supabase
    .from("bookings")
    .update({ session_status: "expired", status: "cancelled" })
    .eq("teacher_id", participantId)
    .eq("student_id", userId)
    .eq("session_status", "waiting_acceptance");

  const [
    { data: teacherBookings, error: teacherBookingsError },
    { data: subscriptions, error: subscriptionError },
  ] = await Promise.all([
    supabase
      .from("bookings")
      .select("id, session_status, student_id")
      .eq("teacher_id", participantId)
      .in("session_status", ["in_progress", "waiting_acceptance"]),
    supabase
      .from("user_subscriptions")
      .select("is_active, remaining_minutes, sessions_remaining")
      .eq("user_id", userId)
      .eq("is_active", true)
      .gt("remaining_minutes", 0),
  ]);
  if (teacherBookingsError) throw teacherBookingsError;
  if (subscriptionError) throw subscriptionError;
  if (teacherBookings?.some((booking) => booking.session_status === "in_progress")) {
    throw instantSessionError("المعلم في جلسة جارية الآن. جرّب مرة أخرى بعد انتهائها.");
  }
  if (teacherBookings?.some((booking) => (
    booking.session_status === "waiting_acceptance" && String(booking.student_id) !== userId
  ))) {
    throw instantSessionError("لدى المعلم طلب جلسة فورية من طالب آخر في الانتظار.");
  }
  const balance = aggregateStudentBalance(subscriptions ?? []);
  if (!balance || balance.remainingMinutes < 15) {
    const availableMinutes = balance?.remainingMinutes ?? 0;
    throw instantSessionError(
      `لا يمكن بدء جلسة فورية مع ${participantName}: الرصيد النشط الذي قرأه التطبيق ${availableMinutes} دقيقة، والحد الأدنى 15 دقيقة.`,
    );
  }

  const teacherId = participantId;
  const studentId = userId;
  const { data: booking, error: bookingError } = await supabase
    .from("bookings")
    .insert({
      teacher_id: teacherId,
      student_id: studentId,
      scheduled_at: now,
      duration_minutes: 15,
      status: "confirmed",
      session_status: "waiting_acceptance",
    })
    .select("id")
    .single();
  if (bookingError || !booking) {
    if (bookingError?.message?.includes("INSUFFICIENT_BALANCE") || bookingError?.code === "P0001") {
      throw instantSessionError(
        `ظهر للتطبيق رصيد نشط قدره ${balance.remainingMinutes} دقيقة، لكن تحقق المنصة النهائي رفض الطلب. قد تكون هناك دقائق محجوزة أو أن رصيد المنصة يحتاج إلى تحديث.`,
      );
    }
    throw bookingError ?? instantSessionError("تعذر إنشاء طلب الجلسة الفورية.");
  }

  let notificationQueued = false;
  try {
    const notificationResult = await customFetch<{ delivered: boolean }>("/api/push/notifications", {
      method: "POST",
      body: JSON.stringify({
        recipientId: teacherId,
        title: "طلب جلسة فورية",
        body: "يريد الطالب بدء جلسة فورية معك. افتح الحجوزات للقبول.",
        type: "instant_session",
        route: "/bookings",
        bookingId: booking.id,
      }),
    });
    notificationQueued = notificationResult.delivered;
  } catch {
    console.warn("[instant-session] Request was saved, but notification delivery was not confirmed.");
  }

  // The booking is authoritative. Never ask the student to retry a saved
  // request just because its notification could not be confirmed.
  return { bookingId: String(booking.id), notificationQueued };
}

type UploadAsset = {
  uri: string;
  name: string;
  mimeType: string;
  size?: number;
  file?: File;
};

async function resolveChatFileUrl(url: string) {
  return signPrivateFile(supabase, url, "chat-files", supabaseUrl);
}

async function openChatFile(url: string, fileName: string) {
  try {
    const resolvedUrl = await resolveChatFileUrl(url);
    if (!resolvedUrl) throw new Error("المرفق غير متاح");
    if (Platform.OS !== "web") {
      // In-app browser sheet: chat attachments never leave the app.
      await WebBrowser.openBrowserAsync(resolvedUrl);
      return;
    }
    const response = await fetch(resolvedUrl);
    if (!response.ok) throw new Error("تعذر تحميل المرفق");
    const rawBlob = await response.blob();
    const isPdf = fileName.toLowerCase().endsWith(".pdf") || rawBlob.type === "application/pdf";
    const blob = isPdf && rawBlob.type !== "application/pdf" ? new Blob([rawBlob], { type: "application/pdf" }) : rawBlob;
    const objectUrl = URL.createObjectURL(blob);
    window.open(objectUrl, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  } catch {
    Alert.alert("تعذر فتح المرفق", "تحقق من الاتصال وحاول مرة أخرى.");
  }
}

function text(row: Row | undefined, ...keys: string[]) {
  if (!row) return "";
  for (const key of keys) {
    if (typeof row[key] === "string" && row[key].trim()) return row[key].trim();
  }
  return "";
}

function batches<T>(items: T[], size = POSTGREST_IN_BATCH_SIZE): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

function dateLabel(raw?: string, locale = "ar-SA") {
  if (!raw) return "—";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat(locale || "ar-SA", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function bookingDateLabel(raw?: string, locale = "ar-SA") {
  if (!raw) return "—";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat(locale || "ar-SA", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

function bookingTimeLabel(raw?: string, locale = "ar-SA") {
  if (!raw) return "—";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat(locale || "ar-SA", {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function bookingStatusLabel(
  status: string,
  sessionStatus: string,
  t: (arabic: string, english: string) => string,
) {
  if (sessionStatus === "in_progress") return t("جلسة جارية", "In progress");
  if (sessionStatus === "waiting_acceptance") return t("بانتظار القبول", "Waiting for acceptance");
  if (status === "confirmed") return t("مؤكد", "Confirmed");
  if (status === "cancelled") return t("ملغى", "Cancelled");
  if (status === "completed") return t("مكتمل", "Completed");
  return status || t("غير محدد", "Unavailable");
}

// Shows the profile photo when avatar_url exists; falls back to the initials (also if the image fails to load).
const WA = { navy: "#173E8C", teal: "#2E9E79", muted: "#6B7A8D", border: "#E4E9EF", bg: "#F4F6F8", fg: "#152238", tealSoft: "#E7F4EF", blueSoft: "#EDF3FB", outBubble: "#DCE7F7", outSub: "#5A6F96" };

function bookingSubject(booking: Row): string {
  const rel = booking?.subjects;
  const name = Array.isArray(rel) ? rel[0]?.name : rel?.name;
  return (typeof name === "string" && name.trim()) || text(booking, "subject");
}

function listTimeLabel(raw?: string, locale = "ar-SA") {
  if (!raw) return "";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const same = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  return new Intl.DateTimeFormat(locale || "ar-SA", same ? { hour: "numeric", minute: "2-digit" } : { day: "numeric", month: "long" }).format(date);
}

function dayLabel(raw?: string, locale = "ar-SA") {
  if (!raw) return "";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale || "ar-SA", { day: "numeric", month: "long" }).format(date);
}

function BrandGradient({ style, children }: { style?: object; children?: React.ReactNode }) {
  return (
    <LinearGradient colors={["#0B78AD", "#025A9C", "#01418A"]} locations={[0, 0.5, 1]} start={{ x: 0.33, y: 0.03 }} end={{ x: 0.67, y: 0.97 }} style={style}>
      <LinearGradient pointerEvents="none" colors={["rgba(46,158,121,0.55)", "rgba(17,126,156,0.25)", "rgba(10,76,143,0)"]} locations={[0, 0.45, 1]} start={{ x: 0.67, y: 0.03 }} end={{ x: 0.33, y: 0.97 }} style={StyleSheet.absoluteFill} />
      {children}
    </LinearGradient>
  );
}

function ParticipantAvatar({ uri, initialsText, color, radius = 13 }: { uri?: string | null; initialsText: string; color: string; radius?: number }) {
  const [failed, setFailed] = useState(false);
  if (uri && !failed) {
    return <Image source={{ uri }} style={{ width: "100%", height: "100%", borderRadius: radius }} resizeMode="cover" onError={() => setFailed(true)} />;
  }
  return <Text style={[styles.avatarInitials, { color }]}>{initialsText}</Text>;
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts.slice(0, 2).map((part) => part[0]).join("") || "؟").toUpperCase();
}

function attachmentLabel(fileType?: string, fileName?: string) {
  if (fileType?.startsWith("audio/")) return "رسالة صوتية";
  if (fileType?.startsWith("image/")) return "صورة";
  if (fileType === "application/pdf" || fileName?.toLowerCase().endsWith(".pdf")) return "ملف PDF";
  return fileName ? "ملف مرفق" : "";
}

function lastMessagePreview(message?: Row) {
  if (!message) return "ابدأ محادثة جديدة";
  return attachmentLabel(message.file_type, message.file_name) || text(message, "content") || "مرفق";
}

function isUnreadMessage(message: Row, userId: string, readMessageIds: Set<string>) {
  return String(message.sender_id) !== userId && !readMessageIds.has(String(message.id));
}

function isActiveParticipant(item: Participant) {
  const closedStatuses = new Set(["cancelled", "completed", "expired", "ended"]);
  return !closedStatuses.has(item.bookingStatus) && !closedStatuses.has(item.sessionStatus);
}

function participantHistoryKey(participant: Pick<Participant, "participantId" | "bookingIds">) {
  return `${participant.participantId}:${[...participant.bookingIds].sort().join(",")}`;
}

function toUploadAsset(asset: { uri: string; name?: string | null; mimeType?: string | null; size?: number; file?: File }): UploadAsset {
  return {
    uri: asset.uri,
    name: asset.name || `attachment-${Date.now()}`,
    mimeType: asset.mimeType || "application/octet-stream",
    size: asset.size,
    file: asset.file,
  };
}

const CHAT_FILE_READ_TIMEOUT_MS = 20_000;
const CHAT_UPLOAD_TIMEOUT_MS = 60_000;
const CHAT_BACKGROUND_TIMEOUT_MS = 15_000;
const CHAT_PROBE_TIMEOUT_MS = 10_000;
// A thread's initial history is bounded to its newest rows so a long thread
// cannot stall on a slow network; older messages arrive through the refresh path.
const CHAT_THREAD_PAGE_SIZE = 200;
const MESSAGES_LOAD_TASKS_TIMEOUT_MS = 15_000;

async function uploadToChat(asset: UploadAsset, bookingId: string) {
  if (!supabase) throw new Error("لا يوجد اتصال بالمنصة");
  if (asset.size && asset.size > 10 * 1024 * 1024) {
    throw new Error("حجم الملف يجب ألا يتجاوز 10 ميجابايت");
  }
  const safeName = asset.name.replace(/[^a-zA-Z0-9._-]/g, "-");
  const path = `${bookingId}/${Date.now()}-${safeName}`;
  let body: File | Blob | ArrayBuffer = asset.file as File;
  if (!body || Platform.OS !== "web") {
    // Local file read: bounded so a stuck read can never leave the bubble on "sending".
    const response = await withTimeout(fetch(asset.uri), CHAT_FILE_READ_TIMEOUT_MS, "Reading the attachment timed out");
    // Native Supabase uploads are more reliable with an ArrayBuffer than a
    // Blob returned by the Expo file picker or recorder.
    body = await withTimeout<Blob | ArrayBuffer>(
      Platform.OS === "web" ? response.blob() : response.arrayBuffer(),
      CHAT_FILE_READ_TIMEOUT_MS,
      "Reading the attachment timed out",
    );
  }
  const upload = await withTimeout(
    supabase.storage.from("chat-files").upload(path, body, {
      contentType: asset.mimeType,
      upsert: false,
    }),
    CHAT_UPLOAD_TIMEOUT_MS,
    "Attachment upload timed out",
  ).catch((uploadError) => {
    // A timed-out upload may still land on the server; remove it best-effort so it does not linger.
    void supabase?.storage.from("chat-files").remove([path]).catch(() => undefined);
    throw uploadError;
  });
  if (upload.error) throw upload.error;
  // Persist only the object path, regardless of the current bucket setting. Resolve a
  // short-lived signed URL only when the message is rendered/opened.
  return { url: path, name: asset.name, type: asset.mimeType, path };
}

function VoiceMessage({
  url,
  fileState,
  retry,
  outgoing,
}: {
  url: string | null;
  fileState: "loading" | "ready" | "error";
  retry: () => void;
  outgoing: boolean;
}) {
  const colors = useColors();
  // Probe the file once before creating the player: deleted storage objects
  // return 500 and the player otherwise retries every failed load several
  // times, flooding the network and logs during live sessions. One Range probe
  // per message, then either a working player or a static unavailable note.
  const [probe, setProbe] = useState<"pending" | "ok" | "bad" | "timeout">("pending");
  useEffect(() => {
    let active = true;
    // Keep a working player while the URL is swapped for a fresh signed one.
    setProbe((current) => (current === "ok" && fileState === "ready" ? "ok" : "pending"));
    if (fileState !== "ready" || !url) return () => { active = false; };
    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (active) setProbe((current) => (current === "ok" ? "ok" : "timeout"));
      controller.abort();
    }, CHAT_PROBE_TIMEOUT_MS);
    fetch(url, { headers: { Range: "bytes=0-0" }, signal: controller.signal })
      .then((r) => { if (active) setProbe(r.ok || r.status === 206 ? "ok" : "bad"); })
      .catch(() => { if (active) setProbe((current) => (current === "ok" ? "ok" : "timeout")); })
      .finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [fileState, url]);
  const player = useAudioPlayer(probe === "ok" ? url : null, { updateInterval: 250 });
  const audioStatus = useAudioPlayerStatus(player);
  if (fileState === "ready" && url && probe === "bad") {
    return (
      <View style={styles.voiceMessage}>
        <Text style={[styles.fileSubtitle, { color: outgoing ? colors.tint : colors.mutedForeground }]}>
          التسجيل الصوتي غير متاح (ربما حُذف من التخزين)
        </Text>
      </View>
    );
  }
  if (fileState !== "ready" || !url || probe !== "ok") {
    if (fileState === "loading" || (fileState === "ready" && probe === "pending")) {
      return (
        <View style={styles.voiceMessage} accessibilityRole="progressbar">
          <ActivityIndicator size="small" color={colors.teal} />
          <Text style={[styles.fileSubtitle, { color: outgoing ? colors.tint : colors.mutedForeground }]}>
            جارٍ تحميل الرسالة الصوتية…
          </Text>
        </View>
      );
    }
    return (
      <Pressable onPress={retry} accessibilityRole="button" style={styles.voiceMessage}>
        <Text style={[styles.fileSubtitle, { color: outgoing ? colors.tint : colors.destructive }]}>
          تعذر تحميل الرسالة الصوتية — اضغط للمحاولة
        </Text>
      </Pressable>
    );
  }
  const progress = audioStatus.duration > 0 ? Math.min(1, audioStatus.currentTime / audioStatus.duration) : 0;
  const duration = audioStatus.duration > 0 ? audioStatus.duration : 0;
  const bars = [0.4, 0.72, 0.52, 0.9, 0.62, 0.35, 0.78, 0.5, 0.95, 0.64, 0.42, 0.7, 0.54, 0.84, 0.48, 0.68];
  return (
    <View style={styles.voiceMessage}>
      <Pressable
        onPress={() => (audioStatus.playing ? player.pause() : player.play())}
        style={[styles.voicePlay, { backgroundColor: outgoing ? colors.tint : colors.tealSoft }]}
        accessibilityLabel={audioStatus.playing ? "إيقاف الرسالة الصوتية" : "تشغيل الرسالة الصوتية"}
      >
        <Icon name={audioStatus.playing ? "pause" : "play"} size={15} color={outgoing ? colors.primary : colors.teal} />
      </Pressable>
      <View style={styles.voiceTrack}>
        <View style={styles.voiceBars}>
          {bars.map((height, index) => (
            <View
              key={index}
              style={[
                styles.voiceBar,
                {
                  height: 8 + height * 15,
                  backgroundColor: index / bars.length <= progress ? (outgoing ? colors.tint : colors.teal) : colors.border,
                },
              ]}
            />
          ))}
        </View>
        <Text style={[styles.voiceTime, { color: outgoing ? colors.tint : colors.mutedForeground }]}>
          {Math.floor(audioStatus.currentTime / 60).toString().padStart(2, "0")}:{Math.floor(audioStatus.currentTime % 60).toString().padStart(2, "0")}
          {duration ? ` / ${Math.floor(duration / 60).toString().padStart(2, "0")}:${Math.floor(duration % 60).toString().padStart(2, "0")}` : ""}
        </Text>
      </View>
    </View>
  );
}

function ImageViewerModal({ visible, uri, onClose }: { visible: boolean; uri: string | null; onClose: () => void }) {
  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.imageViewerBackdrop}>
        <ScrollView
          maximumZoomScale={4}
          minimumZoomScale={1}
          pinchGestureEnabled
          centerContent
          contentContainerStyle={styles.imageViewerContent}
        >
          {uri ? <Image source={{ uri }} style={styles.imageViewerImage} resizeMode="contain" /> : null}
        </ScrollView>
        <Pressable onPress={onClose} style={styles.imageViewerClose} accessibilityRole="button" accessibilityLabel="إغلاق الصورة">
          <Icon name="x" size={22} color="#FFFFFF" />
        </Pressable>
      </View>
    </Modal>
  );
}

function MessageAttachment({ message, outgoing }: { message: Row; outgoing: boolean }) {
  const colors = useColors();
  const url = text(message, "file_url");
  const fileType = text(message, "file_type");
  const fileName = text(message, "file_name") || "المرفق";
  const resolved = usePrivateFileUrl(url, "chat-files");
  const [viewerOpen, setViewerOpen] = useState(false);
  if (!url) return null;
  if (fileType.startsWith("audio/")) {
    return (
      <VoiceMessage
        url={resolved.url}
        fileState={resolved.status}
        retry={resolved.retry}
        outgoing={outgoing}
      />
    );
  }
  if (resolved.status === "loading") {
    return (
      <View style={[styles.fileAttachment, { backgroundColor: outgoing ? colors.primaryForeground : colors.navySoft }]}>
        <ActivityIndicator size="small" color={colors.teal} />
        <Text style={[styles.fileSubtitle, { color: outgoing ? colors.primary : colors.mutedForeground }]}>
          جارٍ تحميل المرفق…
        </Text>
      </View>
    );
  }
  if (resolved.status === "error" || !resolved.url) {
    return (
      <Pressable onPress={() => void openChatFile(url, fileName)} style={[styles.fileAttachment, { backgroundColor: outgoing ? colors.primaryForeground : colors.navySoft }]}>
        <Icon name="alert-circle" size={17} color={colors.destructive} />
        <Text style={[styles.fileSubtitle, { color: outgoing ? colors.primary : colors.destructive }]}>تعذر تحميل المرفق — اضغط للمحاولة</Text>
      </Pressable>
    );
  }
  if (fileType.startsWith("image/")) {
    return (
      <>
        <Pressable onPress={() => setViewerOpen(true)} style={styles.imageAttachment} accessibilityRole="imagebutton" accessibilityLabel={fileName}>
          <BlurHashImage uri={resolved.url} style={styles.attachmentImage} />
          <Text style={[styles.attachmentName, { color: outgoing ? colors.tint : colors.mutedForeground }]} numberOfLines={1}>{fileName}</Text>
        </Pressable>
        <ImageViewerModal visible={viewerOpen} uri={resolved.url} onClose={() => setViewerOpen(false)} />
      </>
    );
  }
  return (
    <Pressable onPress={() => void openChatFile(url, fileName)} style={[styles.fileAttachment, { backgroundColor: outgoing ? colors.primaryForeground : colors.navySoft }]}>
      <View style={[styles.fileIcon, { backgroundColor: outgoing ? colors.tint : colors.primary }]}>
        <Icon name={fileType === "application/pdf" ? "file-text" : "paperclip"} size={17} color={outgoing ? colors.primary : colors.primaryForeground} />
      </View>
      <View style={styles.fileCopy}>
        <Text style={[styles.fileTitle, { color: outgoing ? colors.primary : colors.foreground }]} numberOfLines={1}>{fileName}</Text>
        <Text style={[styles.fileSubtitle, { color: outgoing ? colors.primary : colors.mutedForeground }]}>اضغط لفتح الملف</Text>
      </View>
    </Pressable>
  );
}

function DepthCard({
  children,
  wrapperStyle,
  surfaceStyle,
  surfaceColor,
  depthColor,
  borderColor,
}: {
  children: React.ReactNode;
  wrapperStyle?: object;
  surfaceStyle?: object;
  surfaceColor: string;
  depthColor: string;
  borderColor: string;
}) {
  return (
    <View style={[styles.depthCardWrap, wrapperStyle]}>
      <View style={[styles.depthCardBackplate, { backgroundColor: depthColor, borderColor }]} />
      <View style={[styles.depthCardSurface, surfaceStyle, { backgroundColor: surfaceColor, borderColor }]}>
        {children}
      </View>
    </View>
  );
}

function ParticipantRow({ item, onPress }: { item: Participant; onPress: () => void }) {
  const { t, direction, locale, formatNumber } = useAppPreferences();
  const isRTL = direction === "rtl";
  const hasUnread = item.unreadCount > 0;
  const preview = lastMessagePreview(item.latestMessage);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.waListRow, { flexDirection: isRTL ? "row-reverse" : "row" }, pressed && styles.pressed]}
    >
      <View style={styles.waListAvatar}>
        <ParticipantAvatar uri={item.avatarUrl} initialsText={item.avatar} color={WA.navy} radius={23} />
      </View>
      <View style={[styles.participantCopy, { alignItems: isRTL ? "flex-end" : "flex-start" }]}>
        {item.namePending ? (
          <View style={styles.waListNameSkeleton} />
        ) : (
          <Text style={[styles.waListName, { writingDirection: direction, textAlign: isRTL ? "right" : "left" }]} numberOfLines={1}>{item.name}</Text>
        )}
        <Text style={[styles.waListPreview, { color: hasUnread ? WA.fg : WA.muted, fontFamily: hasUnread ? "Inter_700Bold" : "Inter_400Regular", writingDirection: direction, textAlign: isRTL ? "right" : "left" }]} numberOfLines={1}>{t(preview, { "رسالة صوتية": "Voice message", "صورة": "Image", "ملف PDF": "PDF file", "ملف مرفق": "Attachment", "ابدأ محادثة جديدة": "Start a new conversation", "مرفق": "Attachment" }[preview] ?? preview)}</Text>
      </View>
      <View style={styles.waListMeta}>
        <Text style={[styles.waListTime, { color: hasUnread ? WA.teal : WA.muted }]}>{listTimeLabel(item.latestMessage?.created_at, locale)}</Text>
        {hasUnread ? <View style={styles.waListBadge}><Text style={styles.unreadText}>{item.unreadCount > 9 ? "9+" : formatNumber(item.unreadCount)}</Text></View> : null}
      </View>
    </Pressable>
  );
}

function formatRecordTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function Composer({
  draft,
  onChange,
  onSend,
  onPickImage,
  onPickPdf,
  onRecord,
  onCancelRecord,
  onTogglePause,
  recordPaused,
  recorder,
  menuOpen,
  recording,
  busy,
  disabled,
}: {
  draft: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onPickImage: () => void;
  onPickPdf: () => void;
  onRecord: () => void;
  onCancelRecord: () => void;
  onTogglePause: () => void;
  recordPaused: boolean;
  recorder: ReturnType<typeof useAudioRecorder>;
  menuOpen: boolean;
  recording: boolean;
  busy: boolean;
  disabled: boolean;
}) {
  const colors = useColors();
  const { t, direction } = useAppPreferences();
  const isRTL = direction === "rtl";
  const wrapRef = useRef<View>(null);
  const [keyboardLift, setKeyboardLift] = useState(0);
  // Recorder clock + waveform live here so their frequent updates only
  // re-render the composer. Levels come from expo-audio metering
  // (dB, about -60 to 0). Without metering the bars stay low, not faked.
  const recorderState = useAudioRecorderState(recorder, 100);
  const [recordElapsedMs, setRecordElapsedMs] = useState(0);
  const [recordLevels, setRecordLevels] = useState<number[]>([]);
  const recordPausedRef = useRef(false);
  recordPausedRef.current = recordPaused;
  useEffect(() => {
    if (!recording) {
      setRecordElapsedMs(0);
      setRecordLevels([]);
      return undefined;
    }
    const startedAt = Date.now();
    let accumulated = 0;
    let lastTick = startedAt;
    const timer = setInterval(() => {
      const now = Date.now();
      if (!recordPausedRef.current) accumulated += now - lastTick;
      lastTick = now;
      setRecordElapsedMs(accumulated);
    }, 200);
    return () => clearInterval(timer);
  }, [recording]);
  useEffect(() => {
    if (!recording || recordPaused) return;
    const metering = typeof recorderState.metering === "number" ? recorderState.metering : -60;
    const level = Math.max(0.06, Math.min(1, (metering + 60) / 60));
    setRecordLevels((current) => [...current.slice(-39), level]);
  }, [recorderState.metering, recorderState.durationMillis, recording, recordPaused]);
  // On some Android devices the keyboard still covers the input after the keyboard
  // view has moved it. Measure the input against the keyboard top and lift it by
  // whatever still overlaps. The lift resets when the keyboard closes.
  useEffect(() => {
    if (Platform.OS !== "android") return undefined;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const showSub = Keyboard.addListener("keyboardDidShow", (event) => {
      const keyboardTop = event.endCoordinates.screenY;
      timers.splice(0).forEach(clearTimeout);
      setKeyboardLift(0);
      const check = () => {
        // The keyboard may already be closed by now; never lift in that case.
        if (!Keyboard.isVisible()) { setKeyboardLift(0); return; }
        wrapRef.current?.measureInWindow((_x, y, _w, height) => {
          const overlap = y + height - keyboardTop;
          if (overlap > 2) setKeyboardLift((current) => current + overlap + 6);
        });
      };
      timers.push(setTimeout(check, 350));
    });
    const resetLift = () => { timers.splice(0).forEach(clearTimeout); setKeyboardLift(0); };
    const hideSub = Keyboard.addListener("keyboardDidHide", resetLift);
    const willHideSub = Keyboard.addListener("keyboardWillHide", resetLift);
    return () => {
      showSub.remove();
      hideSub.remove();
      willHideSub.remove();
      timers.forEach(clearTimeout);
    };
  }, []);
  return (
    <View ref={wrapRef} style={[styles.composerWrap, keyboardLift ? { marginBottom: keyboardLift } : null]}>
      {menuOpen && !recording ? (
        <View style={[styles.attachmentMenu, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Pressable onPress={onPickImage} style={({ pressed }) => [styles.menuItem, pressed && styles.pressed]}>
            <View style={[styles.menuIcon, { backgroundColor: colors.tealSoft }]}><Icon name="image" size={17} color={colors.teal} /></View>
            <Text style={[styles.menuText, { color: colors.foreground, writingDirection: direction }]}>{t("صورة JPG أو PNG", "JPG or PNG image")}</Text>
          </Pressable>
          <Pressable onPress={onPickPdf} style={({ pressed }) => [styles.menuItem, pressed && styles.pressed]}>
            <View style={[styles.menuIcon, { backgroundColor: colors.navySoft }]}><Icon name="file-text" size={17} color={colors.primary} /></View>
            <Text style={[styles.menuText, { color: colors.foreground, writingDirection: direction }]}>{t("ملف PDF", "PDF file")}</Text>
          </Pressable>
        </View>
      ) : null}
      {recording ? (
        <View style={[styles.recorderPanel, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={[styles.recorderWaveRow, { flexDirection: isRTL ? "row-reverse" : "row" }]}>
            <Text style={[styles.recorderTimer, { color: colors.foreground }]}>{formatRecordTime(recordElapsedMs)}</Text>
            <View style={[styles.recorderWave, { flexDirection: isRTL ? "row-reverse" : "row" }]}>
              {Array.from({ length: 40 }, (_, index) => {
                const level = recordLevels[recordLevels.length - 1 - index];
                const height = 4 + (level ?? 0.06) * 26;
                return <View key={index} style={[styles.recorderBar, { height, backgroundColor: recordPaused ? colors.mutedForeground : colors.teal, opacity: level === undefined ? 0.25 : 1 }]} />;
              })}
            </View>
          </View>
          <View style={[styles.recorderActions, { flexDirection: isRTL ? "row" : "row-reverse" }]}>
            <Pressable testID="recorder-send" accessibilityLabel={t("إرسال", "Send")} onPress={onRecord} style={[styles.recorderSend, { backgroundColor: colors.teal }]}>
              <Icon name="send" size={20} color={colors.primaryForeground} />
            </Pressable>
            <Pressable testID="recorder-pause" onPress={onTogglePause} style={[styles.recorderPause, { backgroundColor: colors.muted }]}>
              <Icon name={recordPaused ? "mic" : "pause"} size={16} color={recordPaused ? colors.destructive : colors.foreground} />
              <Text style={[styles.recorderPauseText, { color: colors.foreground, writingDirection: direction }]}>{recordPaused ? t("استئناف", "Resume") : t("إيقاف مؤقت", "Pause")}</Text>
            </Pressable>
            <Pressable testID="recorder-cancel" accessibilityLabel={t("حذف", "Delete")} onPress={onCancelRecord} style={[styles.recorderTrash, { backgroundColor: colors.destructive + "22" }]}>
              <Icon name="trash-2" size={20} color={colors.destructive} />
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={[styles.waComposerRow, { flexDirection: isRTL ? "row-reverse" : "row" }]}>
          <View style={[styles.waField, { flexDirection: isRTL ? "row-reverse" : "row" }]}>
            <TextInput value={draft} onChangeText={onChange} editable={!disabled && !busy} placeholder={disabled ? t("لا توجد محادثة متاحة", "No conversation available") : t("اكتب رسالتك…", "Write a message…")} placeholderTextColor={WA.muted} multiline textAlign={isRTL ? "right" : "left"} style={[styles.waInput, { writingDirection: direction }]} />
            <Pressable onPress={onPickImage} disabled={disabled || busy} hitSlop={6} style={({ pressed }) => [styles.waClip, pressed && styles.pressed]}>
              <Icon name="paperclip" size={18} color={WA.muted} />
            </Pressable>
          </View>
          <Pressable onPress={onRecord} disabled={disabled || busy} style={({ pressed }) => [styles.waRound, pressed && styles.pressed]}>
            <Icon name="mic" size={18} color="#FFFFFF" />
          </Pressable>
          <Pressable onPress={onSend} disabled={disabled || busy || !draft.trim()} style={({ pressed }) => [styles.waRound, pressed && styles.pressed]}>
            {busy ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Icon name="send" size={18} color="#FFFFFF" />}
          </Pressable>
        </View>
      )}
    </View>
  );
}

function ConversationView({
  participant,
  messages,
  historyStatus,
  bookingId,
  userId,
  onBack,
  onReload,
  onRetryHistory,
  onInstantSession,
  instantSessionBusy,
  canStartInstantSession,
  onInternalCall,
  callBusy,
  canCall,
}: {
  participant: Participant;
  messages: Row[];
  historyStatus: "loading" | "ready" | "error";
  bookingId: string | null;
  userId: string;
  onBack: () => void;
  onReload: () => Promise<void>;
  onRetryHistory: () => void;
  onInstantSession: () => void;
  instantSessionBusy: boolean;
  canStartInstantSession: boolean;
  onInternalCall: () => void;
  callBusy: "internal" | "phone" | null;
  canCall: boolean;
}) {
  const colors = useColors();
  const { t, direction, locale } = useAppPreferences();
  const isRTL = direction === "rtl";
  const listRef = useRef<FlatList<Row>>(null);
  const shouldStickToBottomRef = useRef(true);
  const initialScrollParticipantRef = useRef<string | null>(null);
  const [draft, setDraft] = useState("");
  const [phoneModalOpen, setPhoneModalOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());
  useEffect(() => {
    let active = true;
    void loadBlockedUserIds(userId).then((ids) => { if (active) setBlockedIds(ids); });
    return () => { active = false; };
  }, [userId]);
  const visibleMessages = useMemo(
    () => messages.filter((item) => String(item.sender_id) === userId || !blockedIds.has(String(item.sender_id))),
    [messages, blockedIds, userId],
  );
  const participantBlocked = blockedIds.has(participant.participantId);
  const submitReport = async (item: Row, reason: ReportReason) => {
    try {
      await reportMessage({ reporterId: userId, reportedUserId: String(item.sender_id), messageId: item.id ? String(item.id) : null, bookingId, reason });
      Alert.alert(t("تم إرسال البلاغ", "Report sent"), t("سيراجع فريقنا البلاغ في أقرب وقت.", "Our team will review your report promptly."));
    } catch (error) {
      Alert.alert(t("تعذر إرسال البلاغ", "Could not send report"), error instanceof Error ? error.message : t("حاول مرة أخرى.", "Please try again."));
    }
  };
  const confirmBlock = (targetId: string) => {
    Alert.alert(t("حظر المستخدم", "Block user"), t("لن تظهر لك رسائل هذا المستخدم بعد الآن. يمكنك إلغاء الحظر لاحقاً.", "You will no longer see messages from this user. You can unblock later."), [
      { text: t("إلغاء", "Cancel"), style: "cancel" },
      {
        text: t("حظر", "Block"),
        style: "destructive",
        onPress: () => {
          void blockUser(userId, targetId)
            .then(() => setBlockedIds((current) => new Set(current).add(targetId)))
            .catch((error) => Alert.alert(t("تعذر الحظر", "Could not block"), error instanceof Error ? error.message : t("حاول مرة أخرى.", "Please try again.")));
        },
      },
    ]);
  };
  const openMessageActions = (item: Row) => {
    Alert.alert(t("خيارات الرسالة", "Message options"), undefined, [
      { text: t("إبلاغ: محتوى مسيء", "Report: abusive content"), onPress: () => void submitReport(item, "abuse") },
      { text: t("إبلاغ: رسالة مزعجة", "Report: spam"), onPress: () => void submitReport(item, "spam") },
      { text: t("إبلاغ: محتوى غير مناسب", "Report: inappropriate"), onPress: () => void submitReport(item, "inappropriate") },
      { text: t("حظر المستخدم", "Block user"), style: "destructive", onPress: () => confirmBlock(String(item.sender_id)) },
      { text: t("إلغاء", "Cancel"), style: "cancel" },
    ]);
  };
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const [recordPaused, setRecordPaused] = useState(false);
  const webCancelRef = useRef(false);
  // Voice notes show up in the list right away and settle once the upload is done.
  type PendingSend = { key: string; kind: "text" | "file" | "voice"; content: string; asset?: UploadAsset; status: "sending" | "failed"; createdAt: string };
  const [pendingSends, setPendingSends] = useState<PendingSend[]>([]);
  const recordStartingRef = useRef(false);
  const webRecorderRef = useRef<MediaRecorder | null>(null);
  const webStreamRef = useRef<MediaStream | null>(null);
  const webChunksRef = useRef<Blob[]>([]);

  // Reset the pause state when a recording session ends. The elapsed timer and
  // waveform levels live inside Composer so their 100ms metering ticks only
  // re-render the recorder bar, not the whole screen (message list included).
  useEffect(() => {
    if (!recording) setRecordPaused(false);
  }, [recording]);

  const toggleRecordPause = () => {
    try {
      if (Platform.OS === "web") {
        const mediaRecorder = webRecorderRef.current;
        if (!mediaRecorder) return;
        if (recordPaused) mediaRecorder.resume(); else mediaRecorder.pause();
      } else if (recordPaused) {
        recorder.record();
      } else {
        recorder.pause();
      }
      setRecordPaused((current) => !current);
    } catch {
      /* keep recording state unchanged */
    }
  };

  const cancelRecording = async () => {
    if (Platform.OS === "web") {
      webCancelRef.current = true;
      webRecorderRef.current?.stop();
      return;
    }
    try {
      await recorder.stop();
    } catch {
      /* already stopped */
    }
    setRecording(false);
  };

  const handleMessageListScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const distanceFromEnd = contentSize.height - layoutMeasurement.height - contentOffset.y;
    shouldStickToBottomRef.current = distanceFromEnd <= MESSAGE_END_THRESHOLD;
  }, []);

  const handleMessageContentSizeChange = useCallback(() => {
    if (shouldStickToBottomRef.current) {
      listRef.current?.scrollToEnd({ animated: false });
    }
  }, []);

  useEffect(() => {
    if (
      historyStatus !== "ready"
      || !messages.length
      || initialScrollParticipantRef.current === participant.id
    ) {
      return undefined;
    }
    initialScrollParticipantRef.current = participant.id;
    shouldStickToBottomRef.current = true;
    const timer = setTimeout(() => listRef.current?.scrollToEnd({ animated: false }), 40);
    return () => clearTimeout(timer);
  }, [historyStatus, messages.length, participant.id]);

  useEffect(() => {
    if (!supabase || !participant.bookingIds.length) return;
    void (async () => {
      const incomingMessageIds = messages
        .filter((message) => String(message.sender_id) !== userId)
        .map((message) => String(message.id));
      await markChatMessagesRead(userId, incomingMessageIds);
    })();
  }, [messages, participant.id, userId]);

  const insertMessage = async (payload: { content: string; kind?: "text" | "file" | "voice"; asset?: { url: string; name: string; type: string; path?: string } }) => {
    if (!supabase || !bookingId) return;
    shouldStickToBottomRef.current = true;
    const result = await withTimeout(
      supabase.from("chat_messages").insert({
        booking_id: bookingId,
        sender_id: userId,
        content: payload.content || attachmentLabel(payload.asset?.type, payload.asset?.name) || "مرفق",
        ...(payload.asset ? { file_url: payload.asset.url, file_name: payload.asset.name, file_type: payload.asset.type } : {}),
      }).select().single(),
      12_000,
      "Chat message insert timed out",
    );
    if (result.error) throw result.error;
    // The message is saved. Return now so the sending bubble / busy state ends right away.
    // Push notification and list refresh run in the background with their own time limits;
    // neither can keep the UI on "sending" and neither can report a send error.
    const recipientId = participant.participantId;
    const messageKind = payload.kind ?? "text";
    const sentBookingId = bookingId;
    void (async () => {
      await withTimeout(
        customFetch<{ delivered: boolean }>("/api/push/messages", {
          method: "POST",
          body: JSON.stringify({ bookingId: sentBookingId, recipientId, kind: messageKind }),
        }),
        CHAT_BACKGROUND_TIMEOUT_MS,
        "Push notification request timed out",
      ).catch(() => undefined);
      // Realtime or the next refresh will pick the message up if this fails.
      await withTimeout(onReload(), CHAT_BACKGROUND_TIMEOUT_MS, "Chat refresh timed out").catch(() => undefined);
    })();
  };

  // Queued sends: the bubble appears instantly, the insert retries with
  // backoff, and a permanent failure becomes a tap-to-retry bubble instead of
  // a lost message. One tap never equals one attempt on a weak network.
  const SEND_RETRY_DELAYS = [2_000, 6_000, 15_000];

  const runPendingSend = async (
    key: string,
    payload: { content: string; kind: "text" | "file" | "voice"; asset?: UploadAsset },
  ) => {
    if (!bookingId) return;
    setPendingSends((current) => current.map((item) => (item.key === key ? { ...item, status: "sending" } : item)));
    let uploaded: { url: string; name: string; type: string; path?: string } | undefined;
    for (let attemptIndex = 0; ; attemptIndex++) {
      try {
        // Upload happens once; retries only redo the database insert.
        if (payload.asset && !uploaded) {
          uploaded = await uploadToChat(payload.asset, bookingId);
        }
        await insertMessage({ content: payload.content, kind: payload.kind, asset: uploaded });
        setPendingSends((current) => current.filter((item) => item.key !== key));
        return;
      } catch {
        if (attemptIndex >= SEND_RETRY_DELAYS.length) {
          setPendingSends((current) => current.map((item) => (item.key === key ? { ...item, status: "failed" } : item)));
          return;
        }
        await new Promise((resolve) => { setTimeout(resolve, SEND_RETRY_DELAYS[attemptIndex]); });
      }
    }
  };

  const queueSend = (payload: { content: string; kind: "text" | "file" | "voice"; asset?: UploadAsset }) => {
    if (!bookingId) return;
    const key = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    shouldStickToBottomRef.current = true;
    setPendingSends((current) => [...current, { key, kind: payload.kind, content: payload.content, asset: payload.asset, status: "sending", createdAt: new Date().toISOString() }]);
    void runPendingSend(key, payload);
  };

  // Persist the queue per conversation so queued/failed messages survive an
  // app restart; resume anything that was still in flight on the next open.
  const pendingSendsStorageKey = bookingId ? `chatPendingSends:${bookingId}` : null;
  const pendingSendsHydratedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!pendingSendsStorageKey) return;
    let cancelled = false;
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(pendingSendsStorageKey);
        if (cancelled) return;
        const stored: PendingSend[] = raw ? JSON.parse(raw) as PendingSend[] : [];
        if (!Array.isArray(stored)) return;
        pendingSendsHydratedRef.current = pendingSendsStorageKey;
        if (stored.length === 0) return;
        setPendingSends((current) => {
          const known = new Set(current.map((item) => item.key));
          const restored = stored.filter((item) => item && typeof item.key === "string" && !known.has(item.key));
          return restored.length ? [...current, ...restored] : current;
        });
        // Resume sends that were interrupted mid-flight. Failed ones stay failed
        // so the user can retry or delete them manually.
        for (const item of stored) {
          if (item.status === "sending") {
            void runPendingSend(item.key, { content: item.content, kind: item.kind, asset: item.asset });
          }
        }
      } catch {
        pendingSendsHydratedRef.current = pendingSendsStorageKey;
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSendsStorageKey]);
  useEffect(() => {
    if (!pendingSendsStorageKey || pendingSendsHydratedRef.current !== pendingSendsStorageKey) return;
    void AsyncStorage.setItem(pendingSendsStorageKey, JSON.stringify(pendingSends)).catch(() => undefined);
  }, [pendingSends, pendingSendsStorageKey]);

  const send = async () => {
    if (!draft.trim() || !bookingId) return;
    const sentText = draft.trim();
    setDraft("");
    queueSend({ content: sentText, kind: "text" });
  };

  const uploadAndSend = async (asset: UploadAsset) => {
    if (!bookingId) return;
    setMenuOpen(false);
    queueSend({ content: "", kind: (asset.mimeType ?? "").startsWith("audio/") ? "voice" : "file", asset });
  };

  const pickImage = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: false,
      quality: 0.9,
    });
    if (!result.canceled && result.assets[0]) {
      await uploadAndSend(toUploadAsset({
        uri: result.assets[0].uri,
        name: result.assets[0].fileName,
        mimeType: result.assets[0].mimeType,
        size: result.assets[0].fileSize,
        file: result.assets[0].file,
      }));
    }
  };

  const pickPdf = async () => {
    const result = await DocumentPicker.getDocumentAsync({ type: "application/pdf", copyToCacheDirectory: true });
    if (!result.canceled && result.assets[0]) {
      await uploadAndSend(toUploadAsset({
        uri: result.assets[0].uri,
        name: result.assets[0].name,
        mimeType: result.assets[0].mimeType || "application/pdf",
        size: result.assets[0].size,
        file: result.assets[0].file,
      }));
    }
  };

  const toggleMenu = () => setMenuOpen((open) => !open);

  const record = async () => {
    if (Platform.OS === "web") {
      if (recording) {
        webRecorderRef.current?.stop();
        return;
      }
      if (busy || !bookingId) return;
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        Alert.alert(t("التسجيل غير مدعوم", "Recording is not supported"), t("لا يدعم هذا المتصفح تسجيل الرسائل الصوتية.", "This browser does not support voice recording."));
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : MediaRecorder.isTypeSupported("audio/webm")
            ? "audio/webm"
            : MediaRecorder.isTypeSupported("audio/mp4")
              ? "audio/mp4"
              : "";
        const mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        webStreamRef.current = stream;
        webChunksRef.current = [];
        mediaRecorder.ondataavailable = (event) => {
          if (event.data.size > 0) webChunksRef.current.push(event.data);
        };
        mediaRecorder.onstop = () => {
          const blobType = webChunksRef.current[0]?.type || mediaRecorder.mimeType || mimeType || "audio/webm";
          const blob = new Blob(webChunksRef.current, { type: blobType });
          stream.getTracks().forEach((track) => track.stop());
          webStreamRef.current = null;
          webRecorderRef.current = null;
          webChunksRef.current = [];
          setRecording(false);
          if (webCancelRef.current) {
            webCancelRef.current = false;
            return;
          }
          if (blob.size < 200) {
        Alert.alert(t("التسجيل قصير جداً", "Recording is too short"), t("سجّل رسالة أطول ثم حاول مرة أخرى.", "Record a longer message and try again."));
            return;
          }
          const extension = blobType.includes("mp4") ? "m4a" : "webm";
          const name = `voice-${Date.now()}.${extension}`;
          const uri = URL.createObjectURL(blob);
          const file = typeof File === "undefined" ? undefined : new File([blob], name, { type: blobType });
          void uploadAndSend({ uri, name, mimeType: blobType, size: blob.size, file }).finally(() => URL.revokeObjectURL(uri));
        };
        mediaRecorder.start(250);
        webRecorderRef.current = mediaRecorder;
        setMenuOpen(false);
        setRecording(true);
      } catch {
        webStreamRef.current?.getTracks().forEach((track) => track.stop());
        webStreamRef.current = null;
        Alert.alert(t("تعذر بدء التسجيل", "Could not start recording"), t("اسمح للمتصفح باستخدام الميكروفون ثم حاول مرة أخرى.", "Allow microphone access and try again."));
      }
      return;
    }

    if (recording) {
      setBusy(true);
      try {
        await recorder.stop();
        setRecording(false);
        if (recorder.uri) {
          await uploadAndSend({ uri: recorder.uri, name: `voice-${Date.now()}.m4a`, mimeType: "audio/m4a" });
        }
      } catch {
        Alert.alert(t("تعذر حفظ التسجيل", "Could not save recording"), t("حاول تسجيل الرسالة مرة أخرى.", "Record the message again."));
        setRecording(false);
      } finally {
        setBusy(false);
      }
      return;
    }
    if (busy || !bookingId || recordStartingRef.current) return;
    recordStartingRef.current = true;
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(t("إذن الميكروفون مطلوب", "Microphone permission required"), t("اسمح للتطبيق باستخدام الميكروفون لإرسال رسالة صوتية.", "Allow microphone access to send a voice message."));
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setMenuOpen(false);
      setRecording(true);
    } catch {
      // A second tap during start-up can fail while the first start is already recording.
      if (recorder.isRecording) {
        setMenuOpen(false);
        setRecording(true);
        return;
      }
      Alert.alert(t("تعذر بدء التسجيل", "Could not start recording"), t("تحقق من إذن الميكروفون ثم حاول مرة أخرى.", "Check microphone permission and try again."));
    } finally {
      recordStartingRef.current = false;
    }
  };

  const listData = pendingSends.length ? ([...visibleMessages, ...pendingSends.map((item) => ({ id: item.key, sender_id: userId, created_at: item.createdAt, content: item.content, __pending: item.status, __kind: item.kind, __name: item.asset?.name }))] as typeof messages) : messages;
  const insets = useSafeAreaInsets();
  const peerOnline = usePeerOnline(participant.participantId);
  const readByPeer = useChatReceipts(userId, messages as { id?: unknown; sender_id?: unknown }[]);
  return (
    <Screen scroll={false} contentStyle={[styles.conversationScreen, { paddingTop: insets.top, paddingBottom: insets.bottom + 8, backgroundColor: WA.bg }]}>
      <KeyboardAvoidingView behavior="padding" style={styles.keyboardRoot} keyboardVerticalOffset={0}>
        <BrandGradient style={styles.waThreadHead}>
          <View style={[styles.waThreadHeadRow, { flexDirection: isRTL ? "row-reverse" : "row" }]}>
            <Pressable
              testID="back-button"
              hitSlop={8}
              onPress={() => { if (router.canGoBack()) onBack(); else router.replace("/(tabs)"); }}
              style={({ pressed }) => [styles.waBack, pressed && styles.pressed]}
            >
              <Icon name={isRTL ? "arrow-right" : "arrow-left"} size={20} color="#FFFFFF" />
            </Pressable>
            <View style={styles.waThreadAvatar}>
              <ParticipantAvatar uri={participant.avatarUrl} initialsText={participant.avatar} color="#FFFFFF" radius={19} />
            </View>
            <View style={[styles.chatHeaderCopy, { alignItems: isRTL ? "flex-end" : "flex-start" }]}>
              <Text style={[styles.waThreadName, { writingDirection: direction, textAlign: isRTL ? "right" : "left", alignSelf: "stretch" }]} numberOfLines={1}>{participant.name}</Text>
              <View style={[styles.waStatusRow, { flexDirection: isRTL ? "row-reverse" : "row", alignSelf: "stretch", justifyContent: isRTL ? "flex-end" : "flex-start" }]}>
                <View style={[styles.waStatusDot, { backgroundColor: peerOnline ? "#7FE0B8" : "rgba(255,255,255,0.5)" }]} />
                <Text style={[styles.waStatusText, { writingDirection: direction }]}>{peerOnline ? t("متصل الآن", "Online") : t("غير متصل", "Offline")}</Text>
              </View>
            </View>
          </View>
        </BrandGradient>
        {canCall ? (
          <View style={styles.callActions}>
            <Pressable
              testID="conversation-internal-call"
              disabled={Boolean(callBusy)}
              onPress={onInternalCall}
              style={({ pressed }) => [styles.callAction, { backgroundColor: colors.tealSoft, borderColor: colors.teal }, pressed && styles.pressed]}
            >
              {callBusy === "internal" ? <ActivityIndicator size="small" color={colors.teal} /> : <Icon name="phone" size={16} color={colors.teal} />}
              <Text style={[styles.callActionText, { color: colors.teal }]}>{callBusy === "internal" ? t("جارٍ الاتصال…", "Calling…") : t("اتصال داخلي", "Internal call")}</Text>
            </Pressable>
            <Pressable testID="conversation-phone-call" disabled={Boolean(callBusy)} onPress={() => setPhoneModalOpen(true)}
              style={[styles.callAction, { backgroundColor: colors.navySoft, borderColor: colors.primary }]}>
              <Icon name="phone-call" size={16} color={colors.primary} />
              <Text style={[styles.callActionText, { color: colors.primary }]}>{t("اتصال برقم مخفي", "Masked phone call")}</Text>
            </Pressable>
          </View>
        ) : null}
        {canStartInstantSession ? (
          <Pressable
            testID="start-instant-session"
            disabled={instantSessionBusy}
            onPress={onInstantSession}
            style={({ pressed }) => [styles.instantSessionButton, isRTL && { flexDirection: "row-reverse" as const }, { backgroundColor: colors.tealSoft, borderColor: colors.teal }, pressed && styles.pressed]}
          >
            {instantSessionBusy ? <ActivityIndicator size="small" color={colors.teal} /> : <Icon name="video" size={16} color={colors.teal} />}
            <Text style={[styles.instantSessionButtonText, { color: colors.teal }]}>{instantSessionBusy ? t("جارٍ التحقق…", "Checking…") : t("بدء جلسة فورية", "Start instant session")}</Text>
          </Pressable>
        ) : null}
        {participantBlocked ? (
          <Pressable
            testID="unblock-user"
            onPress={() => void unblockUser(userId, participant.participantId).then(() => setBlockedIds((current) => { const next = new Set(current); next.delete(participant.participantId); return next; })).catch(() => undefined)}
            style={{ padding: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, marginBottom: 8, marginHorizontal: 10 }}
          >
            <Text style={{ color: colors.foreground, textAlign: "center", fontSize: 11 }}>{t("لقد حظرت هذا المستخدم. اضغط لإلغاء الحظر.", "You blocked this user. Tap to unblock.")}</Text>
          </Pressable>
        ) : null}
        <FlatList
          ref={listRef}
          style={styles.messageListFrame}
          data={listData}
          keyExtractor={(item, index) => String(item.id || `${item.created_at}-${index}`)}
          renderItem={({ item, index }) => {
            const outgoing = String(item.sender_id) === userId;
            const pendingStatus = (item as { __pending?: "sending" | "failed" }).__pending;
            const prev = index > 0 ? listData[index - 1] : undefined;
            const showDay = !prev || dayLabel(prev.created_at, locale) !== dayLabel(item.created_at, locale);
            const dayChip = showDay ? (
              <View style={styles.waDayWrap}><View style={styles.waDayChip}><Text style={styles.waDayText}>{dayLabel(item.created_at, locale)}</Text></View></View>
            ) : null;
            if (pendingStatus) {
              const pendingKey = String(item.id);
              const pendingKind = (item as { __kind?: "text" | "file" | "voice" }).__kind ?? "text";
              const pendingName = (item as { __name?: string }).__name;
              const pendingLabel = pendingStatus === "sending"
                ? (pendingKind === "voice" ? t("جارٍ إرسال الرسالة الصوتية…", "Sending voice message…") : pendingKind === "file" ? t("جارٍ إرسال المرفق…", "Sending attachment…") : (item.content ? String(item.content) : ""))
                : (pendingKind === "voice" ? t("تعذر إرسال الرسالة الصوتية", "Voice message failed") : pendingKind === "file" ? t("تعذر إرسال المرفق", "Attachment failed") : (item.content ? String(item.content) : t("تعذر إرسال الرسالة", "Message failed")));
              return (
                <View>
                  {dayChip}
                  <View style={[styles.waRow, { alignItems: "flex-start" }]}>
                    <View style={[styles.waBubble, styles.waBubbleOut, { opacity: pendingStatus === "sending" ? 0.65 : 1 }]}>
                      <Text style={[styles.waSender, { color: WA.outSub, textAlign: "right" }]}>{t("أنت", "You")}</Text>
                      <View style={{ flexDirection: isRTL ? "row-reverse" : "row", alignItems: "center", gap: 8, minWidth: 160 }}>
                        {pendingStatus === "sending" ? <ActivityIndicator size="small" color={WA.teal} /> : <Icon name="alert-circle" size={18} color={colors.destructive} />}
                        <Text style={[styles.waText, { writingDirection: direction }]} numberOfLines={4}>
                          {pendingLabel}{pendingKind === "file" && pendingName ? ` (${pendingName})` : ""}
                        </Text>
                      </View>
                      {pendingStatus === "failed" ? (
                        <View style={{ flexDirection: isRTL ? "row-reverse" : "row", gap: 14, marginTop: 8 }}>
                          <Pressable onPress={() => { const entry = pendingSends.find((p) => p.key === pendingKey); if (entry) void runPendingSend(pendingKey, { content: entry.content, kind: entry.kind, asset: entry.asset }); }}>
                            <Text style={[styles.waTime, { color: WA.navy, fontFamily: "Inter_700Bold" }]}>{t("إعادة المحاولة", "Retry")}</Text>
                          </Pressable>
                          <Pressable onPress={() => setPendingSends((current) => current.filter((p) => p.key !== pendingKey))}>
                            <Text style={[styles.waTime, { color: WA.outSub }]}>{t("حذف", "Delete")}</Text>
                          </Pressable>
                        </View>
                      ) : null}
                    </View>
                  </View>
                </View>
              );
            }
            return (
              <View>
                {dayChip}
                <View style={[styles.waRow, { alignItems: outgoing ? "flex-start" : "flex-end" }]}>
                  <View style={[styles.waBubble, outgoing ? styles.waBubbleOut : styles.waBubbleIn]}>
                    <Text style={[styles.waSender, { color: outgoing ? WA.outSub : WA.teal }]}>
                      {outgoing ? t("أنت", "You") : participant.name}
                    </Text>
                    <MessageAttachment message={item} outgoing={false} />
                    {text(item, "content") && !attachmentLabel(item.file_type, item.file_name) ? <Text style={styles.waText}>{text(item, "content")}</Text> : null}
                    <View style={styles.waFoot}>
                      <Text style={styles.waTime}>{bookingTimeLabel(item.created_at, locale)}{outgoing ? <Text style={{ color: WA.teal, fontFamily: "Inter_700Bold" }}>{readByPeer.has(String(item.id)) ? "  ✓✓" : "  ✓"}</Text> : null}</Text>
                      {!outgoing ? (
                        <Pressable testID="message-report-button" accessibilityLabel={t("إبلاغ أو حظر", "Report or block")} hitSlop={8} onPress={() => openMessageActions(item)} style={styles.waReport}>
                          <Icon name="flag" size={10} color={WA.muted} />
                          <Text style={styles.waReportText}>{t("إبلاغ / حظر", "Report / Block")}</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                </View>
              </View>
            );
          }}
          ListEmptyComponent={historyStatus === "loading" ? (
            <View style={styles.emptyConversation} accessibilityRole="progressbar">
              <ActivityIndicator size="small" color={colors.teal} />
              <Text style={[styles.emptyConversationBody, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>
                {t("جارٍ تحميل المحادثة السابقة…", "Loading conversation history…")}
              </Text>
            </View>
          ) : historyStatus === "error" ? (
            <View style={styles.emptyConversation} accessibilityRole="alert">
              <View style={[styles.emptyConversationIcon, { backgroundColor: colors.goldSoft }]}><Icon name="alert-circle" size={24} color={colors.accent} /></View>
              <Text style={[styles.emptyConversationTitle, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>
                {t("تعذر تحميل الرسائل السابقة", "Could not load previous messages")}
              </Text>
              <Text style={[styles.emptyConversationBody, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>
                {t("لم تُحذف المحادثة. تحقق من الاتصال ثم أعد المحاولة.", "Your conversation is still saved. Check your connection and try again.")}
              </Text>
              <Pressable
                testID="retry-thread-history"
                accessibilityRole="button"
                onPress={onRetryHistory}
                style={({ pressed }) => [styles.historyRetryButton, { backgroundColor: colors.primary }, pressed && styles.pressed]}
              >
                <Icon name="refresh-cw" size={15} color={colors.primaryForeground} />
                <Text style={[styles.historyRetryText, { color: colors.primaryForeground }]}>
                  {t("إعادة المحاولة", "Retry")}
                </Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.emptyConversation}>
              <View style={[styles.emptyConversationIcon, { backgroundColor: colors.tealSoft }]}><Icon name="message-circle" size={24} color={colors.teal} /></View>
              <Text style={[styles.emptyConversationTitle, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{t("ابدأ المحادثة مع", "Start a conversation with")} {participant.name}</Text>
              <Text style={[styles.emptyConversationBody, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{t("يمكنك إرسال نص أو صورة أو PDF أو رسالة صوتية.", "You can send text, images, PDFs, or voice messages.")}</Text>
            </View>
          )}
          contentContainerStyle={[styles.messageList, visibleMessages.length === 0 && styles.messageListEmpty]}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          onScroll={handleMessageListScroll}
          scrollEventThrottle={16}
          onContentSizeChange={handleMessageContentSizeChange}
        />
        <MaskedPhoneCallModal visible={phoneModalOpen} studentId={participant.participantId} studentName={participant.name}
          bookingId={bookingId} onClose={() => setPhoneModalOpen(false)} />
        <Composer
          draft={draft}
          onChange={setDraft}
          onSend={() => void send()}
          onPickImage={() => { if (menuOpen) void pickImage(); else toggleMenu(); }}
          onPickPdf={() => void pickPdf()}
          onRecord={() => void record()}
          onCancelRecord={() => void cancelRecording()}
          onTogglePause={toggleRecordPause}
          recordPaused={recordPaused}
          recorder={recorder}
          menuOpen={menuOpen}
          recording={recording}
          busy={busy}
          disabled={!bookingId}
        />
      </KeyboardAvoidingView>
    </Screen>
  );
}

export default function MessagesScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { t, direction, formatNumber } = useAppPreferences();
  const isRTL = direction === "rtl";
  const { user } = useAuth();
  const { role } = useAjyal();
  const { startOutgoingCall } = useInternalCall();
  const params = useLocalSearchParams<{ booking?: string; student?: string; participant?: string }>();
  const [bookings, setBookings] = useState<Row[]>([]);
  const [messages, setMessages] = useState<Row[]>([]);
  const [threadHistory, setThreadHistory] = useState<{
    key: string | null;
    status: "idle" | "loading" | "ready" | "error";
    messages: Row[];
  }>({ key: null, status: "idle", messages: [] });
  const threadHistoryRef = useRef(threadHistory);
  threadHistoryRef.current = threadHistory;
  const [profiles, setProfiles] = useState<Row[]>([]);
  const [profilesReady, setProfilesReady] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [instantSessionBusy, setInstantSessionBusy] = useState(false);
  const [callBusy, setCallBusy] = useState<"internal" | "phone" | null>(null);
  const [readMessageIds, setReadMessageIds] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [messageFilter, setMessageFilter] = useState<"all" | "unread" | "active">("all");
  const loadRequestRef = useRef(0);
  const threadHistoryRequestRef = useRef(0);
  const selectedHistoryParticipantRef = useRef<Pick<Participant, "participantId" | "bookingIds"> | null>(null);

  const loadSelectedHistory = useCallback(async (
    participant: Pick<Participant, "participantId" | "bookingIds">,
  ) => {
    const requestId = ++threadHistoryRequestRef.current;
    const key = participantHistoryKey(participant);
    // Render the cached history instantly (persisted per user, so cold starts
    // are instant too); the fetch below refreshes it in the background.
    if (user?.id) await hydrateChatThreadCache(user.id);
    const cached = getCachedThreadMessages<Row>(key);
    setThreadHistory((current) => {
      if (hasCachedThread(key)) {
        return { key, status: "ready", messages: mergeChatMessageRows(cached, current.key === key ? current.messages : []) };
      }
      return current.key === key
        ? { ...current, status: current.status === "ready" && current.messages.length ? "ready" : "loading" }
        : { key, status: "loading", messages: [] };
    });

    try {
      const client = supabase;
      if (!client) throw new Error("Chat history is unavailable.");
      const history = await withTimeout(
        loadParticipantChatHistory(participant.bookingIds, async (bookingIdBatch) => {
          // Newest rows per batch (bounded payload), then back to chronological.
          const result = await client
            .from("chat_messages")
            .select("id,booking_id,sender_id,content,file_url,file_name,file_type,created_at")
            .in("booking_id", bookingIdBatch)
            .order("created_at", { ascending: false })
            .limit(CHAT_THREAD_PAGE_SIZE);
          const rows = result.data ? [...(result.data as Row[])].reverse() : null;
          return { data: rows, error: result.error };
        }),
        12_000,
        "Chat history request timed out",
      );
      const merged = mergeIntoCachedThread(key, history);
      if (requestId !== threadHistoryRequestRef.current) return;
      setThreadHistory((current) => ({
        key,
        status: "ready",
        messages: mergeChatMessageRows(
          merged,
          current.key === key ? current.messages : [],
        ),
      }));
    } catch (historyError) {
      if (requestId !== threadHistoryRequestRef.current) return;
      console.warn(
        "[messages] selected thread history failed:",
        historyError instanceof Error ? historyError.message : historyError,
      );
      // Never downgrade a thread that already has messages on screen (from the
      // persisted cache): keep showing them; the background refresh retries.
      setThreadHistory((current) => current.key === key
        ? (current.messages.length ? { ...current, status: "ready" } : { ...current, status: "error" })
        : { key, status: "error", messages: [] });
    }
  }, []);

  const backgroundLoadRef = useRef<Promise<void> | null>(null);
  useEffect(() => {
    if (user?.id) void hydrateChatThreadCache(user.id);
  }, [user?.id]);
  const loadNow = useCallback(async (options: { showLoading?: boolean } = {}) => {
    const requestId = ++loadRequestRef.current;
    const showLoading = options.showLoading ?? true;
    if (!supabase || !user) {
      setBookings([]);
      setMessages([]);
      setProfiles([]);
      setLoading(false);
      setError(false);
      return;
    }
    const client = supabase;
    if (showLoading) setLoading(true);
    setError(false);
    try {
      // Render the conversation list as soon as bookings arrive. The old
      // implementation waited for every message and every profile before
      // rendering anything, so one slow PostgREST request made the whole page
      // look stuck.
      const bookingTimeout = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error("MESSAGES_BOOKINGS_TIMEOUT")), 8_000);
      });
      const bookingResult = await Promise.race([
        client
          .from("bookings")
          .select("id, student_id, teacher_id, subject_id, subjects(name), status, session_status, scheduled_at, created_at")
          .or(`student_id.eq.${user.id},teacher_id.eq.${user.id}`)
          .order("scheduled_at", { ascending: false }),
        bookingTimeout,
      ]);
      if (bookingResult.error) throw bookingResult.error;
      const bookingRows = (bookingResult.data ?? []) as Row[];
      if (requestId !== loadRequestRef.current) return;
      setBookings(bookingRows);
      if (showLoading) setLoading(false);

      let fetchedProfiles: Row[] | null = null;
      let fetchedMessages: Row[] | null = null;
      const ids = bookingRows.map((row) => String(row.id));
      const participantIds = [
        ...new Set(
          bookingRows.map((row) =>
            String(row.student_id) === user.id ? String(row.teacher_id) : String(row.student_id),
          ),
        ),
      ];
      // Profiles and messages load independently so names never wait for the
      // message history. The message list is bounded to the newest rows.
      const profilesTask = Promise.all(
        batches(participantIds).map((participantIdBatch) =>
          client.from("public_profiles").select("user_id,full_name,avatar_url").in("user_id", participantIdBatch),
        ),
      ).then((results) => {
        if (requestId !== loadRequestRef.current) return;
        const profileError = results.find((result) => result.error)?.error;
        if (profileError) console.warn("[messages] profile lookup failed:", profileError.message);
        else {
          fetchedProfiles = results.flatMap((result) => result.data ?? []) as Row[];
          setProfiles(fetchedProfiles);
        }
        setProfilesReady(true);
      }).catch((profileFailure) => {
        console.warn("[messages] profile lookup failed:", profileFailure);
        if (requestId === loadRequestRef.current) setProfilesReady(true);
      });
      const messagesTask = Promise.all(
        batches(ids).map((bookingIdBatch) =>
          client
            .from("chat_messages")
            .select("id,booking_id,sender_id,content,file_name,file_type,created_at")
            .in("booking_id", bookingIdBatch)
            .order("created_at", { ascending: false })
            .limit(400),
        ),
      ).then((results) => {
        if (requestId !== loadRequestRef.current) return;
        const messageError = results.find((result) => result.error)?.error;
        if (messageError) console.warn("[messages] message history failed:", messageError.message);
        else {
          const rows = results.flatMap((result) => result.data ?? []) as Row[];
          rows.sort((a, b) => new Date(String(a.created_at)).getTime() - new Date(String(b.created_at)).getTime());
          fetchedMessages = rows;
          setMessages(rows);
        }
      }).catch((messageFailure) => {
        console.warn("[messages] message history failed:", messageFailure);
      });
      // Bounded: a stalled profile/message request must not keep load() (and everything that
      // awaits it, such as the post-send refresh) pending forever. The list is already shown.
      await withTimeout(
        Promise.all([profilesTask, messagesTask]),
        MESSAGES_LOAD_TASKS_TIMEOUT_MS,
        "Messages load timed out",
      ).catch((taskTimeout) => {
        console.warn("[messages] background load did not finish:", taskTimeout instanceof Error ? taskTimeout.message : taskTimeout);
      });
      // Persist the list so the next open renders real names instantly.
      // Fields whose fetch failed keep their last good snapshot values.
      if (requestId === loadRequestRef.current) {
        const previous = peekChatListSnapshot(user.id);
        writeChatListSnapshot(user.id, {
          bookings: bookingRows,
          profiles: fetchedProfiles ?? previous?.profiles ?? [],
          messages: fetchedMessages ?? previous?.messages ?? [],
        });
      }
    } catch (loadError) {
      if (requestId !== loadRequestRef.current) return;
      console.warn(
        "[messages] load failed:",
        loadError instanceof Error ? loadError.message : loadError,
      );
      setError(true);
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  }, [user?.id]);

  // Background reloads (realtime events, post-send refresh) share one in-flight request
  // instead of each starting a full bookings + profiles + messages fan-out.
  const load = useCallback((options: { showLoading?: boolean } = {}): Promise<void> => {
    if (options.showLoading === false) {
      if (backgroundLoadRef.current) return backgroundLoadRef.current;
      const run = loadNow(options).finally(() => {
        if (backgroundLoadRef.current === run) backgroundLoadRef.current = null;
      });
      backgroundLoadRef.current = run;
      return run;
    }
    return loadNow(options);
  }, [loadNow]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let seeded = false;
      if (user?.id) {
        const snapshot = await readChatListSnapshot(user.id);
        if (!cancelled && snapshot && snapshot.bookings.length) {
          setBookings(snapshot.bookings);
          setProfiles(snapshot.profiles);
          setProfilesReady(true);
          setMessages(snapshot.messages);
          setLoading(false);
          seeded = true;
        }
      }
      if (!cancelled) void load({ showLoading: !seeded });
    })();
    return () => {
      cancelled = true;
      loadRequestRef.current += 1;
    };
  }, [load, user?.id]);

  useEffect(() => {
    if (!user?.id) {
      setReadMessageIds(new Set());
      return undefined;
    }
    let mounted = true;
    const refreshReadState = async () => {
      const next = await getReadChatMessageIds(user.id);
      if (mounted) setReadMessageIds(next);
    };
    void refreshReadState();
    const unsubscribe = subscribeToChatReadState((changedUserId) => {
      if (changedUserId === user.id) void refreshReadState();
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [user?.id]);

  useEffect(() => {
    const client = supabase;
    if (!client || !user || !bookings.length) return;
    const bookingIds = new Set(bookings.map((booking) => String(booking.id)));
    const bookingIdList = [...bookingIds];
    const channelName = `mobile-chat-${user.id}-${Date.now()}`;
    let reloadDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    const handleMessageChange = (payload: { eventType: string; new: unknown }) => {
      if (payload.eventType === "INSERT") {
        const incoming = payload.new as Row;
        const bookingId = String(incoming.booking_id ?? "");
        if (!bookingId || !bookingIds.has(bookingId)) return;

        setMessages((current) => mergeChatMessageRows(current, [incoming]));
        const selectedParticipant = selectedHistoryParticipantRef.current;
        if (selectedParticipant?.bookingIds.includes(bookingId)) {
          const historyKey = participantHistoryKey(selectedParticipant);
          mergeIntoCachedThread(historyKey, [incoming]);
          setThreadHistory((current) => current.key === historyKey
            ? {
                ...current,
                status: current.status === "loading" ? "loading" : "ready",
                messages: mergeChatMessageRows(current.messages, [incoming]),
              }
            : current);
        }
        return;
      }

      // UPDATE/DELETE events can arrive in bursts (read marks, edits): coalesce into one reload.
      if (reloadDebounceTimer) return;
      reloadDebounceTimer = setTimeout(() => {
        reloadDebounceTimer = null;
        void load({ showLoading: false });
        const selectedParticipant = selectedHistoryParticipantRef.current;
        if (selectedParticipant) void loadSelectedHistory(selectedParticipant);
      }, 1_500);
    };

    // Chunked channels with a hard cap: one filter per booking id, but never
    // more than REALTIME_MAX_BOOKING_CHANNELS channels (see
    // bookingMessageRealtimeFilterGroups). bookingIdList is newest-first, so
    // the live threads are the recent ones; older threads refresh via polling.
    const channels = bookingMessageRealtimeFilterGroups(bookingIdList).map((bookingIdGroup, groupIndex) => {
      const channel = client.channel(`${channelName}-${groupIndex}`);
      for (const bookingId of bookingIdGroup) {
        channel.on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "chat_messages",
          filter: `booking_id=eq.${bookingId}`,
        }, handleMessageChange);
      }
      channel.subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.warn(`[messages] Realtime unavailable: ${status}`);
        }
      });
      return channel;
    });
    return () => {
      if (reloadDebounceTimer) clearTimeout(reloadDebounceTimer);
      for (const channel of channels) void client.removeChannel(channel);
    };
  }, [user?.id, bookings.map((booking) => String(booking.id)).join(","), load, loadSelectedHistory]);

  useEffect(() => {
    const requestedParticipant = typeof params.participant === "string" ? params.participant : typeof params.student === "string" ? params.student : null;
    if (requestedParticipant) {
      const matching = participants.find((item) => item.participantId === requestedParticipant);
      if (matching) setSelectedId(matching.id);
      return;
    }
    if (typeof params.booking === "string") {
      const booking = bookings.find((row) => String(row.id) === params.booking);
      if (booking && user) {
        const participantId = String(booking.student_id) === user.id ? String(booking.teacher_id) : String(booking.student_id);
        const matching = participants.find((item) => item.participantId === participantId);
        if (matching) setSelectedId(matching.id);
      }
    }
  }, [params.booking, params.participant, params.student, bookings, profiles, user?.id]);

  const participants = useMemo<Participant[]>(() => {
    if (!user) return [];
    const byId = new Map<string, Participant>();
    const profilesByUserId = new Map(profiles.map((profile) => [String(profile.user_id), profile]));
    const bookingsById = new Map(bookings.map((booking) => [String(booking.id), booking]));
    for (const booking of bookings) {
      const participantId = String(booking.student_id) === user.id ? String(booking.teacher_id) : String(booking.student_id);
      const profile = profilesByUserId.get(participantId);
      const resolvedName = text(profile, "full_name", "display_name", "name");
      const name = resolvedName || t("مستخدم أجيال المعرفة", "Ajyal Knowledge user");
      const namePending = !resolvedName && !profilesReady;
      const bookingId = String(booking.id);
      const existing = byId.get(participantId);
      if (existing) {
        existing.bookingIds.push(bookingId);
        // Bookings are normally sorted newest first, but keep the selection
        // correct if the source order changes.
        if (new Date(text(booking, "scheduled_at", "created_at")).getTime() > new Date(existing.scheduledAt).getTime()) {
          existing.bookingId = bookingId;
          existing.subject = bookingSubject(booking);
          existing.scheduledAt = text(booking, "scheduled_at", "created_at");
          existing.bookingStatus = text(booking, "status");
          existing.sessionStatus = text(booking, "session_status");
        }
      } else {
        byId.set(participantId, {
          id: participantId,
          participantId,
          name,
          namePending,
          roleLabel: String(booking.student_id) === user.id ? "معلم" : "طالب",
          avatar: initials(name),
          avatarUrl: text(profile, "avatar_url") || null,
          bookingId,
          subject: bookingSubject(booking),
          scheduledAt: text(booking, "scheduled_at", "created_at"),
          bookingStatus: text(booking, "status"),
          sessionStatus: text(booking, "session_status"),
          bookingIds: [bookingId],
          unreadCount: 0,
        });
      }
    }
    for (const message of messages) {
      const booking = bookingsById.get(String(message.booking_id));
      if (!booking) continue;
      const participantId = String(booking.student_id) === user.id ? String(booking.teacher_id) : String(booking.student_id);
      const item = byId.get(participantId);
      if (!item) continue;
      if (!item.latestMessage || new Date(message.created_at).getTime() > new Date(item.latestMessage.created_at).getTime()) item.latestMessage = message;
      if (isUnreadMessage(message, user.id, readMessageIds)) item.unreadCount += 1;
    }
    return [...byId.values()].sort((a, b) => new Date(b.latestMessage?.created_at || 0).getTime() - new Date(a.latestMessage?.created_at || 0).getTime());
  }, [bookings, messages, profiles, profilesReady, readMessageIds, user]);

  const selected = participants.find((item) => item.id === selectedId) || null;
  const selectedHistoryKey = selected ? participantHistoryKey(selected) : null;
  selectedHistoryParticipantRef.current = selected
    ? { participantId: selected.participantId, bookingIds: selected.bookingIds }
    : null;
  const hasSelectedHistory = Boolean(selectedHistoryKey && threadHistory.key === selectedHistoryKey);
  const selectedMessages = hasSelectedHistory ? threadHistory.messages : [];
  const selectedHistoryStatus = hasSelectedHistory && threadHistory.status !== "idle"
    ? threadHistory.status
    : "loading";
  useEffect(() => {
    if (!selected) {
      threadHistoryRequestRef.current += 1;
      setThreadHistory({ key: null, status: "idle", messages: [] });
      return undefined;
    }
    void loadSelectedHistory(selected);
    return () => {
      threadHistoryRequestRef.current += 1;
    };
  }, [selected?.id, selected?.bookingIds.join(","), loadSelectedHistory]);

  // The conversation view covers the screen; hide the bottom tab bar while it is open.
  // Focus-aware so leaving the messages tab by any path (back, header arrow, tab
  // switch, deep link) always restores the bar.
  useFocusEffect(useCallback(() => {
    setTabBarHidden(Boolean(selected));
    return () => setTabBarHidden(false);
  }, [selected]));

  const selectedBookingId = selected?.bookingId || null;
  const selectedBookingIdsKey = selected?.bookingIds.join(",") ?? "";
  useFocusEffect(useCallback(() => {
    setActiveChatBookingIds(selectedBookingIdsKey ? selectedBookingIdsKey.split(",") : []);
    return () => setActiveChatBookingIds([]);
  }, [selectedBookingIdsKey]));
  useFocusEffect(useCallback(() => {
    if (!selectedHistoryKey || !selectedBookingIdsKey || !supabase) return undefined;

    const client = supabase;
    const bookingIds = selectedBookingIdsKey.split(",").filter(Boolean);
    let cancelled = false;
    let requestInFlight = false;

    const refreshRecentMessages = async () => {
      if (cancelled || requestInFlight || AppState.currentState !== "active") return;
      const snapshot = threadHistoryRef.current;
      if (snapshot.key !== selectedHistoryKey || snapshot.status === "loading") return;
      requestInFlight = true;
      const latestCreatedAt = snapshot.messages.at(-1)?.created_at;

      try {
        const recentMessages = await loadParticipantChatHistory(bookingIds, async (bookingIdBatch) => {
          let query = client
            .from("chat_messages")
            .select("id,booking_id,sender_id,content,file_url,file_name,file_type,created_at")
            .in("booking_id", bookingIdBatch)
            .order("created_at", { ascending: true });
          if (typeof latestCreatedAt === "string" && latestCreatedAt) {
            query = query.gte("created_at", latestCreatedAt);
          }
          const result = await query;
          return { data: result.data as Row[] | null, error: result.error };
        });
        if (cancelled || recentMessages.length === 0) return;

        setMessages((current) => mergeChatMessageRows(current, recentMessages));
        setThreadHistory((current) => current.key === selectedHistoryKey
          ? {
              ...current,
              status: "ready",
              messages: mergeChatMessageRows(current.messages, recentMessages),
            }
          : current);
      } catch (refreshError) {
        if (!cancelled) {
          console.warn(
            "[messages] recent message refresh failed:",
            refreshError instanceof Error ? refreshError.message : refreshError,
          );
        }
      } finally {
        requestInFlight = false;
      }
    };

    const timer = setInterval(() => void refreshRecentMessages(), 20_000);
    const appStateListener = AppState.addEventListener("change", (state) => {
      if (state === "active") void refreshRecentMessages();
    });
    void refreshRecentMessages();

    return () => {
      cancelled = true;
      clearInterval(timer);
      appStateListener.remove();
    };
  }, [selectedHistoryKey, selectedBookingIdsKey]));
  const visibleParticipants = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase();
    return participants.filter((item) => {
      const searchable = [
        item.name,
        item.subject,
        item.roleLabel,
        lastMessagePreview(item.latestMessage),
        item.bookingId,
      ].join(" ").toLocaleLowerCase();
      const matchesSearch = !query || searchable.includes(query);
      const matchesFilter = messageFilter === "all"
        || (messageFilter === "unread" && item.unreadCount > 0)
        || (messageFilter === "active" && isActiveParticipant(item));
      return matchesSearch && matchesFilter;
    });
  }, [messageFilter, participants, searchQuery]);

  const startSelectedInstantSession = async () => {
    if (!selected || !user || role !== "student" || instantSessionBusy) return;
    setInstantSessionBusy(true);
    try {
      const result = await createInstantSession({
        userId: user.id,
        participantId: selected.participantId,
        participantName: selected.name,
      });
      Alert.alert(
        result.notificationQueued ? "تم تسجيل طلب الجلسة" : "تم تسجيل الطلب دون تأكيد الإشعار",
        result.notificationQueued
          ? "تم حفظ الطلب وتسجيل إشعار المعلم في المنصة. ستظهر الجلسة بعد القبول."
          : "الطلب محفوظ وسيظهر في الحجوزات، لكن تعذر تأكيد إشعار المعلم. لا تنشئ طلباً جديداً؛ تابع الطلب من الحجوزات.",
      );
      await load();
    } catch (error: unknown) {
      Alert.alert("تعذر بدء الجلسة الفورية", error instanceof Error ? error.message : "تحقق من الرصيد والاتصال ثم حاول مرة أخرى.");
    } finally {
      setInstantSessionBusy(false);
    }
  };

  const startSelectedInternalCall = async () => {
    if (!selected || role !== "teacher" || callBusy) return;
    setCallBusy("internal");
    try {
      await startOutgoingCall(selected.participantId, selectedBookingId || undefined, undefined, selected.name);
      Alert.alert("تم بدء الاتصال الداخلي", `يرن الآن عند ${selected.name}.`);
    } catch (error) {
      Alert.alert("تعذر بدء الاتصال الداخلي", error instanceof Error ? error.message : "تحقق من اتصال الطالب ثم حاول مرة أخرى.");
    } finally {
      setCallBusy(null);
    }
  };

  if (selected && user) {
    return (
        <ConversationView
          key={selected.id}
        participant={selected}
        messages={selectedMessages}
        historyStatus={selectedHistoryStatus}
        bookingId={selectedBookingId}
        userId={user.id}
        onBack={() => setSelectedId(null)}
        onReload={async () => {
          await Promise.all([
            load({ showLoading: false }),
            loadSelectedHistory(selected),
          ]);
        }}
        onRetryHistory={() => void loadSelectedHistory(selected)}
        onInstantSession={() => void startSelectedInstantSession()}
        instantSessionBusy={instantSessionBusy}
        canStartInstantSession={role === "student"}
        onInternalCall={() => void startSelectedInternalCall()}
        callBusy={callBusy}
        canCall={role === "teacher" && selected.roleLabel === "طالب"}
      />
    );
  }

  const rowDir = isRTL ? ("row-reverse" as const) : ("row" as const);
  const chipOptions = [
    { value: "all" as const, label: t("الكل", "All") },
    { value: "unread" as const, label: t("غير مقروءة", "Unread") },
    { value: "active" as const, label: t("نشطة", "Active") },
  ];
  return (
    <Screen contentStyle={{ paddingHorizontal: 0, paddingTop: insets.top, backgroundColor: WA.bg }}>
      <BrandGradient style={styles.waListHead}>
        <View style={[styles.waHeadRow, { flexDirection: rowDir }]}>
          <View style={styles.waLogoBox}><Image source={BRAND_ICON} style={styles.waLogo} resizeMode="contain" tintColor="#FFFFFF" /></View>
          <View style={[styles.waHeadCopy, { alignItems: isRTL ? "flex-end" : "flex-start" }]}>
            <Text style={[styles.waBrandName, { writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{t("أجيال المعرفة", "Ajyal Knowledge")}</Text>
            <Text style={[styles.waBrandTag, { writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{t("نتعلم اليوم، نصنع الغد", "Learn today, shape tomorrow")}</Text>
          </View>
          <Pressable onPress={() => void load({ showLoading: false })} disabled={loading} hitSlop={8} style={({ pressed }) => [styles.waRefresh, pressed && styles.pressed]}>
            <Icon name="refresh-cw" size={16} color={loading ? "rgba(255,255,255,0.5)" : "#FFFFFF"} />
          </Pressable>
        </View>
        <View style={[styles.waSearch, { flexDirection: rowDir }]}>
          <Icon name="search" size={16} color="rgba(255,255,255,0.75)" />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t("ابحث باسم المعلم أو الطالب أو الرسالة", "Search by participant or message")}
            placeholderTextColor="rgba(255,255,255,0.7)"
            returnKeyType="search"
            clearButtonMode="never"
            style={[styles.waSearchInput, { writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}
          />
          {searchQuery ? (
            <Pressable onPress={() => setSearchQuery("")} hitSlop={8} style={styles.searchClear}>
              <Icon name="x" size={15} color="rgba(255,255,255,0.8)" />
            </Pressable>
          ) : null}
        </View>
      </BrandGradient>
      <View style={[styles.waChipsRow, { flexDirection: rowDir }]}>
        <View style={[styles.waChipsLabel, { flexDirection: rowDir }]}>
          <Icon name="sliders" size={13} color={WA.teal} />
          <Text style={[styles.waChipsLabelText, { writingDirection: direction }]}>{t("عرض", "View")}</Text>
        </View>
        {chipOptions.map((filter) => {
          const on = messageFilter === filter.value;
          return (
            <Pressable key={filter.value} onPress={() => setMessageFilter(filter.value)} style={({ pressed }) => [styles.waChip, { backgroundColor: on ? WA.tealSoft : WA.bg, borderColor: on ? WA.teal : WA.border }, pressed && styles.pressed]}>
              <Text style={[styles.waChipText, { color: on ? WA.teal : WA.muted, writingDirection: direction }]}>{filter.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={[styles.waSection, { flexDirection: rowDir }]}>
        <Text style={[styles.waSectionTitle, { writingDirection: direction }]}>{t("المحادثات", "Conversations")}</Text>
        <Text style={styles.waSectionCount}>{formatNumber(visibleParticipants.length)} / {formatNumber(participants.length)}</Text>
      </View>
      <View style={styles.waListBody}>
        {loading ? <View style={styles.loading}><ActivityIndicator color={colors.teal} /><Text style={[styles.loadingText, { color: colors.mutedForeground, writingDirection: direction }]}>{t("جارٍ تحميل محادثاتك…", "Loading your conversations…")}</Text></View>
          : error && !participants.length ? <EmptyState icon="alert-circle" title={t("تعذر تحميل الرسائل", "Could not load messages")} body={t("تحقق من الاتصال ثم حاول مرة أخرى.", "Check your connection and try again.")} action={t("إعادة المحاولة", "Try again")} onAction={() => void load()} />
            : !participants.length ? <EmptyState icon="message-circle" title={t("لا توجد محادثات بعد", "No conversations yet")} body={t("ستظهر هنا محادثة كل معلم أو طالب عند وجود حجز مرتبط.", "A conversation will appear here when there is a related booking.")} />
              : !visibleParticipants.length ? <EmptyState icon="search" title={t("لا توجد نتائج مطابقة", "No matching conversations")} body={t("جرّب تغيير كلمة البحث أو الفلتر.", "Try a different search term or filter.")} action={t("مسح البحث", "Clear search")} onAction={() => { setSearchQuery(""); setMessageFilter("all"); }} />
                : visibleParticipants.map((participant) => <ParticipantRow key={participant.id} item={participant} onPress={() => setSelectedId(participant.id)} />)}
      </View>
      <View style={[styles.waSafety, { flexDirection: rowDir }]}>
        <Icon name="shield" size={14} color={WA.teal} />
        <Text style={[styles.waSafetyText, { writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{t("محادثاتك محمية داخل المنصة، ويمكنك مشاركة النصوص والصور وملفات PDF والرسائل الصوتية بأمان.", "Your conversations stay protected in the platform. Share text, images, PDFs, and voice notes safely.")}</Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  conversationScreen: { flex: 1, paddingHorizontal: 0 },
  keyboardRoot: { flex: 1, minHeight: 0 },
  depthCardWrap: { position: "relative", overflow: "visible" },
  depthCardBackplate: { position: "absolute", left: 2, right: -2, top: 4, bottom: -4, borderWidth: 1, borderRadius: 18, opacity: 0.95 },
  depthCardSurface: { position: "relative", borderWidth: 1, borderRadius: 18, overflow: "hidden" },
  introCardWrap: { marginBottom: 8 },
  introCard: { minHeight: 52, padding: 10, flexDirection: "row", alignItems: "center" },
  introIcon: { width: 36, height: 36, borderRadius: 12, alignItems: "center", justifyContent: "center", marginLeft: 10, shadowColor: "#173E8C", shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  introCopy: { flex: 1, alignItems: "flex-end" },
  introEyebrow: { width: "100%", textAlign: "right", writingDirection: "rtl", fontSize: 10, fontFamily: "Inter_500Medium" },
  introTitle: { width: "100%", textAlign: "right", writingDirection: "rtl", fontSize: 16, lineHeight: 22, fontFamily: "Inter_700Bold", marginTop: 0 },
  introBody: { width: "100%", textAlign: "right", writingDirection: "rtl", fontSize: 10, lineHeight: 16, fontFamily: "Inter_400Regular", marginTop: 5 },
  featureRow: { alignItems: "center", gap: 5, marginTop: 10 },
  featurePill: { minHeight: 25, borderRadius: 10, paddingHorizontal: 8, flexDirection: "row", alignItems: "center", gap: 4 },
  featurePillText: { fontSize: 9, fontFamily: "Inter_600SemiBold", writingDirection: "rtl" },
  searchPanelWrap: { marginBottom: 8 },
  searchPanel: { padding: 8 },
  searchInputWrap: { minHeight: 38, borderWidth: 1, borderRadius: 14, paddingHorizontal: 11, alignItems: "center", gap: 8 },
  searchInput: { flex: 1, minHeight: 34, paddingHorizontal: 2, paddingVertical: 4, fontSize: 11, fontFamily: "Inter_400Regular" },
  searchClear: { width: 25, height: 30, alignItems: "center", justifyContent: "center" },
  filterRow: { alignItems: "center", gap: 6, marginTop: 6 },
  filterLabel: { alignItems: "center", gap: 4, marginRight: 2 },
  filterLabelText: { fontSize: 10, fontFamily: "Inter_500Medium", writingDirection: "rtl" },
  filterChip: { minHeight: 26, borderWidth: 1, borderRadius: 11, paddingHorizontal: 10, alignItems: "center", justifyContent: "center" },
  filterChipText: { fontSize: 10, fontFamily: "Inter_600SemiBold", writingDirection: "rtl" },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 },
  sectionTitleWrap: { alignItems: "center", gap: 7 },
  sectionMark: { width: 5, height: 19, borderRadius: 3 },
  sectionTitle: { flex: 1, minWidth: 0, fontSize: 16, fontFamily: "Inter_700Bold", writingDirection: "rtl" },
  sectionCount: { fontSize: 11, fontFamily: "Inter_400Regular", writingDirection: "rtl" },
  sectionActions: { alignItems: "center", gap: 8 },
  refreshButton: { width: 30, height: 30, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  participantRowWrap: { marginBottom: 6 },
  participantRow: { minHeight: 74, borderWidth: 1, borderRadius: 14, padding: 9, flexDirection: "row", alignItems: "center", position: "relative", overflow: "hidden" },
  participantTint: { position: "absolute", width: 150, height: 150, borderRadius: 75, top: -74, right: -52, opacity: 0.55 },
  participantAccent: { position: "absolute", width: 4, borderRadius: 2, top: 14, bottom: 14, right: 0, opacity: 0.85 },
  participantAvatar: { width: 42, height: 42, borderRadius: 14, borderWidth: 1, alignItems: "center", justifyContent: "center", marginLeft: 9, position: "relative", shadowColor: "#173E8C", shadowOpacity: 0.12, shadowRadius: 7, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  avatarInitials: { fontSize: 13, fontFamily: "Inter_700Bold" },
  avatarUnreadDot: { position: "absolute", width: 10, height: 10, borderRadius: 5, right: -2, top: -2, borderWidth: 2 },
  participantCopy: { flex: 1, minWidth: 0 },
  participantTopLine: { width: "100%", alignItems: "center", gap: 6 },
  participantName: { flex: 1, textAlign: "right", writingDirection: "rtl", fontSize: 13, fontFamily: "Inter_700Bold" },
  bookingSchedule: { width: "100%", marginTop: 7, gap: 3 },
  bookingScheduleLine: { width: "100%", fontSize: 10, lineHeight: 15, marginTop: 1, fontFamily: "Inter_500Medium" },
  participantBottom: { width: "100%", flexDirection: "row", alignItems: "center", marginTop: 2, gap: 7 },
  participantPreview: { flex: 1, textAlign: "right", writingDirection: "rtl", fontSize: 11 },
  unreadBadge: { minWidth: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center", paddingHorizontal: 5 },
  unreadText: { color: "#FFFFFF", fontSize: 9, fontFamily: "Inter_700Bold" },
  participantMetaLine: { width: "100%", flexDirection: "row", alignItems: "center", gap: 6, marginTop: 7, paddingTop: 6, borderTopWidth: 1 },
  roleText: { flex: 1, textAlign: "right", writingDirection: "rtl", fontSize: 9, fontFamily: "Inter_500Medium" },
  statusPill: { minHeight: 20, borderRadius: 8, paddingHorizontal: 6, flexDirection: "row", alignItems: "center", gap: 4, maxWidth: 94 },
  statusPillDot: { width: 5, height: 5, borderRadius: 3 },
  statusPillText: { fontSize: 8, fontFamily: "Inter_600SemiBold", writingDirection: "rtl" },
  rowArrow: { width: 18, alignItems: "flex-start" },
  loading: { minHeight: 180, justifyContent: "center", alignItems: "center", gap: 10 },
  loadingText: { fontSize: 11, fontFamily: "Inter_400Regular", writingDirection: "rtl" },
  safetyNoteWrap: { marginTop: 8 },
  safetyNote: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 7, padding: 12 },
  safetyText: { flex: 1, textAlign: "right", writingDirection: "rtl", fontSize: 10, lineHeight: 16, fontFamily: "Inter_400Regular" },
  conversationMeta: { minHeight: 34, borderWidth: 1, borderRadius: 12, flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 7, paddingHorizontal: 11, marginBottom: 9 },
  onlineDot: { width: 7, height: 7, borderRadius: 4 },
  chatHeader: { minHeight: 62, borderWidth: 1, borderRadius: 16, paddingHorizontal: 9, paddingVertical: 8, alignItems: "center", gap: 9, marginBottom: 8 },
  chatHeaderBack: { width: 34, height: 34, borderRadius: 11, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  chatHeaderAvatar: { width: 42, height: 42, borderRadius: 14, borderWidth: 1, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  chatHeaderCopy: { flex: 1, minWidth: 0 },
  chatHeaderName: { fontSize: 14, lineHeight: 20, fontFamily: "Inter_700Bold" },
  chatHeaderStatus: { alignItems: "center", gap: 5 },
  chatHeaderMeta: { width: "100%", fontSize: 9, lineHeight: 14, fontFamily: "Inter_400Regular", marginTop: 1 },
  conversationMetaText: { fontSize: 10, fontFamily: "Inter_500Medium", writingDirection: "rtl" },
  callActions: { flexDirection: "row", gap: 7, marginHorizontal: 10, marginVertical: 8 },
  callAction: { flex: 1, minHeight: 42, borderWidth: 1, borderRadius: 14, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 6, paddingHorizontal: 7 },
  callActionText: { fontSize: 10, fontFamily: "Inter_700Bold", writingDirection: "rtl" },
  phoneModalBackdrop: { flex: 1, justifyContent: "flex-end" },
  phoneModalCard: { borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingBottom: 30 },
  phoneModalHeader: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 18 },
  phoneModalIcon: { width: 48, height: 48, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  phoneModalCopy: { flex: 1, alignItems: "flex-end" },
  phoneModalTitle: { fontSize: 16, fontFamily: "Inter_700Bold", writingDirection: "rtl" },
  phoneModalSubtitle: { fontSize: 11, fontFamily: "Inter_400Regular", marginTop: 3, writingDirection: "rtl" },
  phoneModalClose: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  phoneModalLoading: { minHeight: 160, alignItems: "center", justifyContent: "center", gap: 10 },
  phoneModalResult: { minHeight: 240, alignItems: "center", justifyContent: "center", gap: 10 },
  phoneModalBody: { fontSize: 11, lineHeight: 18, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl" },
  phoneBalanceRow: { minHeight: 48, borderWidth: 1, borderRadius: 14, paddingHorizontal: 13, flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  phoneBalanceValue: { fontSize: 14, fontFamily: "Inter_700Bold" },
  phoneInfoBox: { minHeight: 54, borderWidth: 1, borderRadius: 14, padding: 11, flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 16 },
  phoneFieldRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  phoneLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", writingDirection: "rtl" },
  phoneMinutesInput: { width: 78, height: 42, borderWidth: 1, borderRadius: 12, textAlign: "center", fontSize: 13, fontFamily: "Inter_600SemiBold" },
  phoneCostRow: { minHeight: 45, borderTopWidth: 1, borderBottomWidth: 1, flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  phoneError: { fontSize: 11, fontFamily: "Inter_600SemiBold", textAlign: "right", marginBottom: 10 },
  phoneModalActions: { flexDirection: "row", gap: 8, marginTop: 12 },
  phoneModalPrimary: { flex: 1, minHeight: 48, borderRadius: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7 },
  phoneModalPrimaryText: { fontSize: 12, fontFamily: "Inter_700Bold", writingDirection: "rtl" },
  phoneModalSecondary: { flex: 1, minHeight: 48, borderRadius: 14, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  phoneModalSecondaryText: { fontSize: 12, fontFamily: "Inter_600SemiBold", writingDirection: "rtl" },
  instantSessionButton: { minHeight: 38, borderWidth: 1, borderRadius: 14, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 7, marginHorizontal: 10, marginVertical: 8 },
  instantSessionButtonText: { fontSize: 11, fontFamily: "Inter_700Bold", writingDirection: "rtl" },
  messageListFrame: { flex: 1, minHeight: 0 },
  messageList: { flexGrow: 1, justifyContent: "flex-end", paddingTop: 4, paddingBottom: 6, paddingHorizontal: 10 },
  messageListEmpty: { justifyContent: "center" },
  messageRow: { width: "100%", marginBottom: 9 },
  messageBubble: { maxWidth: "92%", minWidth: 120, borderWidth: 1, borderRadius: 17, padding: 11 },
  messageSender: { textAlign: "right", writingDirection: "rtl", fontSize: 9, lineHeight: 13, fontFamily: "Inter_700Bold", marginBottom: 4 },
  messageText: { textAlign: "right", writingDirection: "rtl", fontSize: 12, lineHeight: 20, fontFamily: "Inter_500Medium" },
  messageDate: { textAlign: "right", writingDirection: "rtl", fontSize: 9, fontFamily: "Inter_400Regular", marginTop: 6 },
  emptyConversation: { alignItems: "center", justifyContent: "center", paddingVertical: 46 },
  emptyConversationIcon: { width: 56, height: 56, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  emptyConversationTitle: { textAlign: "center", writingDirection: "rtl", fontSize: 14, fontFamily: "Inter_700Bold", marginTop: 12 },
  emptyConversationBody: { textAlign: "center", writingDirection: "rtl", fontSize: 11, fontFamily: "Inter_400Regular", marginTop: 6 },
  historyRetryButton: { minHeight: 42, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 18, borderRadius: 13, marginTop: 14 },
  historyRetryText: { fontSize: 12, fontFamily: "Inter_600SemiBold" },
  composerWrap: { paddingHorizontal: 10, paddingVertical: 8 },
  composer: { minHeight: 57, borderWidth: 1, borderRadius: 18, padding: 7, flexDirection: "row", alignItems: "flex-end", gap: 4, width: "100%" },
  composerInput: { flex: 1, minHeight: 39, maxHeight: 90, paddingHorizontal: 8, paddingVertical: 8, fontSize: 12, fontFamily: "Inter_400Regular", writingDirection: "rtl" },
  composerAction: { width: 35, height: 39, alignItems: "center", justifyContent: "center" },
  sendButton: { width: 39, height: 39, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  attachmentMenu: { borderWidth: 1, borderRadius: 16, padding: 6, marginBottom: 7, flexDirection: "row", gap: 4 },
  menuItem: { flex: 1, minHeight: 52, borderRadius: 12, alignItems: "center", justifyContent: "center", gap: 4 },
  menuIcon: { width: 28, height: 28, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  menuText: { fontSize: 9, fontFamily: "Inter_600SemiBold", writingDirection: "rtl" },
  recordingBar: { minHeight: 57, borderWidth: 1, borderRadius: 18, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", gap: 8 },
  recorderPanel: { borderWidth: 1, borderRadius: 22, paddingHorizontal: 14, paddingVertical: 10, gap: 10 },
  recorderWaveRow: { alignItems: "center", gap: 10 },
  recorderTimer: { fontSize: 14, fontFamily: "Inter_600SemiBold", minWidth: 40, textAlign: "center" },
  recorderWave: { flex: 1, height: 34, alignItems: "center", justifyContent: "flex-start", gap: 2, overflow: "hidden" },
  recorderBar: { width: 3, borderRadius: 2 },
  recorderActions: { alignItems: "center", justifyContent: "space-between", gap: 10 },
  recorderSend: { width: 54, height: 54, borderRadius: 27, alignItems: "center", justifyContent: "center" },
  recorderPause: { flex: 1, height: 48, borderRadius: 24, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  recorderPauseText: { fontSize: 13, fontFamily: "Inter_600SemiBold" },
  recorderTrash: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  recordDot: { width: 9, height: 9, borderRadius: 5 },
  recordingText: { flex: 1, textAlign: "right", writingDirection: "rtl", fontSize: 11, fontFamily: "Inter_600SemiBold" },
  stopRecord: { width: 38, height: 38, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  imageAttachment: { maxWidth: 230 },
  imageViewerBackdrop: { flex: 1, backgroundColor: "#000000" },
  imageViewerContent: { flexGrow: 1, alignItems: "center", justifyContent: "center" },
  imageViewerImage: { width: "100%", height: "100%" },
  imageViewerClose: { position: "absolute", top: 48, right: 20, width: 38, height: 38, borderRadius: 19, backgroundColor: "rgba(255,255,255,0.18)", alignItems: "center", justifyContent: "center" },
  attachmentImage: { width: 210, height: 145, borderRadius: 12 },
  attachmentName: { textAlign: "right", writingDirection: "rtl", fontSize: 9, fontFamily: "Inter_400Regular", marginTop: 5 },
  fileAttachment: { minWidth: 190, maxWidth: 240, borderRadius: 12, padding: 8, flexDirection: "row", alignItems: "center", gap: 8 },
  fileIcon: { width: 34, height: 34, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  fileCopy: { flex: 1, minWidth: 0 },
  fileTitle: { textAlign: "right", writingDirection: "rtl", fontSize: 10, fontFamily: "Inter_700Bold" },
  fileSubtitle: { textAlign: "right", writingDirection: "rtl", fontSize: 9, fontFamily: "Inter_400Regular", marginTop: 3 },
  voiceMessage: { minWidth: 205, flexDirection: "row", alignItems: "center", gap: 9 },
  voicePlay: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  voiceTrack: { flex: 1 },
  voiceBars: { height: 28, flexDirection: "row", alignItems: "center", gap: 3 },
  voiceBar: { width: 4, borderRadius: 3 },
  voiceTime: { textAlign: "right", fontSize: 9, fontFamily: "Inter_400Regular", marginTop: 2 },
  waListHead: { paddingHorizontal: 14, paddingVertical: 12, overflow: "hidden" },
  waHeadRow: { alignItems: "center", gap: 9, marginBottom: 10 },
  waLogoBox: { width: 32, height: 32, borderRadius: 11, backgroundColor: "rgba(255,255,255,0.16)", alignItems: "center", justifyContent: "center" },
  waLogo: { width: 19, height: 19, resizeMode: "contain" },
  waHeadCopy: { flex: 1 },
  waBrandName: { alignSelf: "stretch", fontSize: 15, fontFamily: "Inter_700Bold", color: "#FFFFFF" },
  waBrandTag: { alignSelf: "stretch", fontSize: 9.5, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.75)" },
  waRefresh: { width: 24, height: 24, alignItems: "center", justifyContent: "center" },
  waSearch: { minHeight: 36, borderRadius: 18, backgroundColor: "rgba(255,255,255,0.14)", borderWidth: 1, borderColor: "rgba(255,255,255,0.2)", alignItems: "center", gap: 8, paddingHorizontal: 12 },
  waSearchInput: { flex: 1, minHeight: 34, paddingVertical: 4, fontSize: 11, fontFamily: "Inter_400Regular", color: "#FFFFFF" },
  waChipsRow: { alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "#FFFFFF", borderBottomWidth: 1, borderBottomColor: "#E4E9EF" },
  waChipsLabel: { alignItems: "center", gap: 4 },
  waChipsLabelText: { fontSize: 10, fontFamily: "Inter_500Medium", color: "#6B7A8D" },
  waChip: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 3 },
  waChipText: { fontSize: 10, fontFamily: "Inter_600SemiBold" },
  waSection: { alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "#F4F6F8" },
  waSectionTitle: { fontSize: 11, fontFamily: "Inter_700Bold", color: "#6B7A8D" },
  waSectionCount: { fontSize: 10, fontFamily: "Inter_400Regular", color: "#6B7A8D" },
  waListBody: { backgroundColor: "#FFFFFF" },
  waListRow: { alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: "#FFFFFF", borderBottomWidth: 1, borderBottomColor: "#EEF1F5" },
  waListAvatar: { width: 46, height: 46, borderRadius: 23, backgroundColor: "#EDF3FB", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  waListName: { alignSelf: "stretch", fontSize: 13.5, fontFamily: "Inter_700Bold", color: "#152238" },
  waListNameSkeleton: { height: 13, width: 110, borderRadius: 7, backgroundColor: "#E5EAF1" },
  waListPreview: { alignSelf: "stretch", fontSize: 11.5, marginTop: 2 },
  waListMeta: { alignItems: "center", gap: 4 },
  waListTime: { fontSize: 9.5, fontFamily: "Inter_400Regular" },
  waListBadge: { minWidth: 19, height: 19, borderRadius: 10, backgroundColor: "#2E9E79", alignItems: "center", justifyContent: "center", paddingHorizontal: 5 },
  waSafety: { margin: 10, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E4E9EF", borderRadius: 14, padding: 11, alignItems: "center", gap: 7 },
  waSafetyText: { flex: 1, fontSize: 9.5, lineHeight: 15, fontFamily: "Inter_400Regular", color: "#6B7A8D" },
  waThreadHead: { paddingHorizontal: 12, paddingVertical: 10, overflow: "hidden" },
  waThreadHeadRow: { alignItems: "center", gap: 10 },
  waBack: { alignItems: "center", justifyContent: "center" },
  waThreadAvatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: "rgba(255,255,255,0.16)", borderWidth: 1, borderColor: "rgba(255,255,255,0.25)", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  waThreadName: { fontSize: 14, fontFamily: "Inter_700Bold", color: "#FFFFFF" },
  waStatusRow: { alignItems: "center", gap: 5 },
  waStatusDot: { width: 6, height: 6, borderRadius: 3 },
  waStatusText: { fontSize: 10, fontFamily: "Inter_400Regular", color: "#D9F2E8" },
  waDayWrap: { alignItems: "center", marginTop: 6, marginBottom: 10 },
  waDayChip: { backgroundColor: "#FFFFFF", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 4, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 1, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  waDayText: { fontSize: 9.5, fontFamily: "Inter_400Regular", color: "#6B7A8D" },
  waRow: { width: "100%", marginBottom: 6 },
  waBubble: { maxWidth: "82%", paddingTop: 7, paddingHorizontal: 9, paddingBottom: 6, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 1, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  waBubbleIn: { backgroundColor: "#FFFFFF", borderTopLeftRadius: 12, borderTopRightRadius: 12, borderBottomLeftRadius: 12, borderBottomRightRadius: 3 },
  waBubbleOut: { backgroundColor: "#DCE7F7", borderTopLeftRadius: 12, borderTopRightRadius: 12, borderBottomRightRadius: 12, borderBottomLeftRadius: 3 },
  waSender: { textAlign: "right", writingDirection: "rtl", fontSize: 9, fontFamily: "Inter_700Bold", marginBottom: 2 },
  waText: { textAlign: "right", writingDirection: "rtl", fontSize: 12.5, lineHeight: 19, fontFamily: "Inter_400Regular", color: "#152238" },
  waFoot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 3 },
  waTime: { fontSize: 9, fontFamily: "Inter_400Regular", color: "#6B7A8D" },
  waReport: { flexDirection: "row", alignItems: "center", gap: 3 },
  waReportText: { fontSize: 9, fontFamily: "Inter_400Regular", color: "#6B7A8D" },
  waComposerRow: { alignItems: "center", gap: 7 },
  waField: { flex: 1, minHeight: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", gap: 8, paddingHorizontal: 12, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  waInput: { flex: 1, minHeight: 40, maxHeight: 90, paddingVertical: 8, fontSize: 12.5, fontFamily: "Inter_400Regular", color: "#152238" },
  waClip: { alignItems: "center", justifyContent: "center" },
  waRound: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#2E9E79", alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.72 },
});