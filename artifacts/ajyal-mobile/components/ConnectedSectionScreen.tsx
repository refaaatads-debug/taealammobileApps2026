import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Linking, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { VideoView, useVideoPlayer } from "expo-video";
import { useColors } from "@/hooks/useColors";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { useAjyal } from "@/hooks/useAjyal";
import { EmptyState, Header, Icon, Screen, SectionHeading } from "@/components/AjyalUI";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { hasAiTutorFeature, isSubscriptionActive } from "@/lib/subscriptionEntitlements";
import { getAvailableTeacherBalance, groupTeacherEarningsByMonthAndType } from "@/lib/teacherFinance";
import {
  configureSessionRecordingWebVideo,
  getSessionRecordingObjectPath,
  resolveSessionMaterialRecordingUrl,
} from "@/lib/sessionMaterialPresentation";

type Row = Record<string, unknown>;
type AiReport = Row & {
  summary?: unknown;
  performance_score?: unknown;
  quality_score?: unknown;
  usefulness_score?: unknown;
  data_level?: unknown;
  duration_minutes?: unknown;
  teacher_speaking_minutes?: unknown;
  student_speaking_minutes?: unknown;
  total_messages?: unknown;
  teacher_messages_count?: unknown;
  student_messages_count?: unknown;
  total_silence_seconds?: unknown;
  extracted_topics?: unknown;
  detected_questions?: unknown;
  gap_warnings?: unknown;
  generated_at?: unknown;
};
type ConnectedSection = "subscriptions" | "subscription" | "invoices" | "wallet" | "materials" | "teacher-materials";
type ConsumptionRecord = {
  id: string;
  subjectName: string;
  teacherName: string;
  packageName: string;
  deliveryMode: string;
  recordStatus: string;
  packageMinutes: number;
  reservedMinutes: number;
  teachingMinutes: number;
  actualMinutes: number;
  releasedMinutes: number;
  reservationStatus: string | null;
  shortSession: boolean;
  scheduledAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
};

function text(row: Row, ...keys: string[]): string | null {
  for (const key of keys) {
    if (typeof row[key] === "string" && row[key]) return row[key] as string;
  }
  return null;
}

function value(row: Row, ...keys: string[]): unknown {
  for (const key of keys) {
    if (row[key] !== null && row[key] !== undefined) return row[key];
  }
  return null;
}

function number(row: Row, ...keys: string[]): number | null {
  for (const key of keys) {
    if (typeof row[key] === "number" && Number.isFinite(row[key])) return row[key] as number;
  }
  return null;
}

function parseAiReport(raw: unknown): AiReport | null {
  let parsed = raw;
  if (typeof parsed === "string") {
    if (!parsed.trim()) return null;
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as AiReport : null;
}

function reportNumber(report: AiReport, key: string): number | null {
  return typeof report[key] === "number" && Number.isFinite(report[key]) ? report[key] as number : null;
}

function reportStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (typeof item === "string") return item.trim();
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const row = item as Row;
        return text(row, "label", "text", "title", "question", "topic", "message") ?? "";
      }
      return "";
    })
    .filter(Boolean);
}

function boolean(row: Row, ...keys: string[]): boolean | null {
  for (const key of keys) {
    if (typeof row[key] === "boolean") return row[key] as boolean;
  }
  return null;
}

function planFeatures(plan: Row): string[] {
  const raw = plan.features;
  const listedFeatures = Array.isArray(raw)
    ? raw.filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    : [];
  const derivedFeatures = [
    hasAiTutorFeature(plan) ? "مدرس ذكي AI" : null,
    boolean(plan, "has_recording") ? "تسجيل الحصص" : null,
    boolean(plan, "has_priority_booking") ? "أولوية الحجز" : null,
    plan.tier !== "basic" ? "تقارير مفصلة" : null,
    plan.tier === "basic" ? "دعم فني عبر الشات" : plan.tier === "standard" ? "دعم فني عبر الشات والبريد" : "دعم فني بأولوية",
  ].filter((value): value is string => Boolean(value));
  const features = raw && typeof raw === "object" && !Array.isArray(raw)
      ? Object.entries(raw as Record<string, unknown>)
        .filter(([, value]) => Boolean(value))
        .map(([key]) => key)
      : listedFeatures;
  return [...new Set([...features, ...derivedFeatures])];
}

function subscriptionStatus(row: Row | null): "فعال" | "منتهي" | "موقوف" | "غير مشترك" {
  if (!row) return "غير مشترك";
  if (isSubscriptionActive(row)) return "فعال";
  const depleted = (number(row, "remaining_minutes") ?? 0) <= 0;
  if (depleted) return "منتهي";
  if (boolean(row, "is_active") === false) return "موقوف";
  return "غير مشترك";
}

function statusStyle(status: string, colors: ReturnType<typeof useColors>) {
  if (status === "فعال") return { color: colors.teal, backgroundColor: colors.tealSoft };
  if (status === "منتهي") return { color: colors.mutedForeground, backgroundColor: colors.background };
  if (status === "موقوف") return { color: colors.destructive, backgroundColor: colors.accent };
  return { color: colors.mutedForeground, backgroundColor: colors.background };
}

function money(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(2)} SAR`;
}

function minutesLabel(minutes: number, t?: (arabic: string, english: string) => string, formatNumber?: (value: number) => string): string {
  const label = (value: number, arabic: string, english: string) => `${formatNumber ? formatNumber(value) : value} ${t ? t(arabic, english) : arabic}`;
  const safeMinutes = Math.max(0, Math.round(minutes));
  const hours = Math.floor(safeMinutes / 60);
  const remaining = safeMinutes % 60;
  if (hours > 0 && remaining > 0) return `${label(hours, "س", "hr")} ${label(remaining, "د", "min")}`;
  if (hours > 0) return label(hours, "س", "hr");
  return label(remaining, "د", "min");
}

function actualMinutes(session: Row): number {
  const deducted = number(session, "deducted_minutes") ?? 0;
  if (deducted > 0) return deducted;
  const seconds = number(session, "duration_seconds") ?? 0;
  if (seconds > 0) return Math.ceil(seconds / 60);
  const startedAt = text(session, "started_at");
  const endedAt = text(session, "ended_at");
  if (startedAt && endedAt) {
    const elapsedSeconds = (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000;
    if (elapsedSeconds >= 60) return Math.ceil(elapsedSeconds / 60);
  }
  return Math.max(0, number(session, "duration_minutes") ?? 0);
}

function dateTimeLabel(value: string | null, locale = "ar-SA"): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function totalMinutesForSubscription(subscription: Row, plan: Row | undefined): number {
  const totalHours = number(subscription, "total_hours") ?? 0;
  if (totalHours > 0) return totalHours * 60;
  const sessions = number(plan ?? {}, "sessions_count", "session_count") ?? 0;
  const duration = number(subscription, "session_duration_minutes")
    ?? number(plan ?? {}, "session_duration_minutes")
    ?? 0;
  return sessions * duration;
}

function urlFromRow(row: Row, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && /^https?:\/\//i.test(value)) return value;
  }
  const metadata = row.metadata;
  if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
    for (const key of keys) {
      const value = (metadata as Record<string, unknown>)[key];
      if (typeof value === "string" && /^https?:\/\//i.test(value)) return value;
    }
  }
  return null;
}

function useRealtimeRefresh(userId: string | undefined, tables: string[]) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!supabase || !userId) return;
    const topic = `mobile-billing-${userId}-${tables.join("-")}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const channel = supabase.channel(topic);
    for (const table of tables) {
      const userColumn = table === "invoices" ? "student_id"
        : ["teacher_earnings", "withdrawal_requests", "teacher_payments"].includes(table) ? "teacher_id"
          : "user_id";
      channel.on("postgres_changes", {
        event: "*",
        schema: "public",
        table,
        filter: `${userColumn}=eq.${userId}`,
      }, () => setRevision((value) => value + 1));
    }
    void channel.subscribe((status) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        console.warn(`[billing] Realtime channel ${status.toLowerCase()}; refresh-on-focus remains available.`);
      }
    });
    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [userId, tables.join("|")]);
  return revision;
}

function useMaterialsRealtimeRefresh(userId: string | undefined, teacher: boolean) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!supabase || !userId) return;
    const role = teacher ? "teacher" : "student";
    const column = teacher ? "teacher_id" : "student_id";
    const channel = supabase.channel(`mobile-session-materials-${role}-${userId}`);
    channel.on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "session_materials",
      filter: `${column}=eq.${userId}`,
    }, () => setRevision((value) => value + 1));
    channel.subscribe();
    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [userId, teacher]);
  return revision;
}

function dateLabel(value: string | null, locale = "ar-SA"): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" }).format(date);
}

function useRemoteData<T>(key: readonly unknown[], loader: () => Promise<T>, refreshToken?: unknown) {
  const query = useQuery<T, Error>({
    queryKey: ["connected-section", ...key],
    queryFn: loader,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  const previousRefreshToken = React.useRef(refreshToken);
  useEffect(() => {
    if (previousRefreshToken.current === refreshToken) return;
    previousRefreshToken.current = refreshToken;
    void query.refetch();
  }, [query.refetch, refreshToken]);

  const reload = useCallback(async () => {
    await query.refetch();
  }, [query.refetch]);
  const error = query.data === undefined && query.error
    ? query.error.message || "تعذر تحميل البيانات"
    : null;
  return { data: query.data ?? null, loading: query.isLoading, error, reload };
}

function SectionHeader({ eyebrow, title, avatarText }: { eyebrow: string; title: string; avatarText?: string }) {
  return <Header onBack={() => router.back()} eyebrow={eyebrow} title={title} avatarText={avatarText} onAvatar={() => router.push("/profile")} />;
}

function StateBlock({ loading, error, empty, onRetry }: { loading: boolean; error: string | null; empty: boolean; onRetry: () => void }) {
  const colors = useColors();
  const { t, direction } = useAppPreferences();
  if (loading) return <View style={styles.state}><ActivityIndicator color={colors.teal} /><Text style={[styles.stateText, { color: colors.mutedForeground, writingDirection: direction }]}>{t("جارٍ مزامنة بيانات المنصة…", "Syncing platform data…")}</Text></View>;
  if (error) return <EmptyState icon="alert-circle" title={t("تعذر تحميل بيانات المنصة", "Could not load platform data")} body={t("تحقق من الاتصال والصلاحيات ثم حاول مرة أخرى.", "Check your connection and permissions, then try again.")} action={t("إعادة المحاولة", "Try again")} onAction={onRetry} />;
  if (empty) return <EmptyState icon="inbox" title={t("لا توجد بيانات متاحة", "No data available")} body={t("لم تُرجع المنصة سجلات مرتبطة بهذا الحساب حتى الآن.", "The platform has not returned records linked to this account yet.")} />;
  return null;
}

function ValueRow({ label, value }: { label: string; value: string }) {
  const colors = useColors();
  return <View style={[styles.valueRow, { borderBottomColor: colors.border }]}><Text style={[styles.value, { color: colors.foreground }]}>{value}</Text><Text style={[styles.label, { color: colors.mutedForeground }]}>{label}</Text></View>;
}

function PlanCard({ plan, onChoose, disabled }: { plan: Row; onChoose: () => void; disabled?: boolean }) {
  const colors = useColors();
  const { t, direction, formatNumber } = useAppPreferences();
  const name = text(plan, "name_ar", "name", "title") ?? "باقة تعليمية";
  const description = text(plan, "description_ar", "description");
  const priceValue = number(plan, "price", "amount");
  const sessions = number(plan, "sessions_count", "session_count");
  const duration = number(plan, "session_duration_minutes");
  const features = planFeatures(plan);
  return (
    <View style={[styles.planCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={[styles.planCardTop, { backgroundColor: colors.goldSoft }]}>
        <View style={[styles.iconBox, { backgroundColor: colors.card }]}><Icon name="award" size={20} color={colors.accentForeground} /></View>
        <View style={styles.planPrice}>
          <Text style={[styles.price, { color: colors.primary }]}>{priceValue === null ? "—" : formatNumber(priceValue)}</Text>
          {priceValue !== null ? <Text style={[styles.priceCurrency, { color: colors.accentForeground }]}>{t("ر.س", "SAR")}</Text> : null}
        </View>
      </View>
      <Text style={[styles.cardTitle, { color: colors.foreground, writingDirection: direction }]}>{t(name, name)}</Text>
      {description ? <Text style={[styles.cardBody, { color: colors.mutedForeground, writingDirection: direction }]}>{description}</Text> : null}
      {sessions !== null ? <ValueRow label={t("عدد الجلسات", "Sessions")} value={`${formatNumber(sessions)} ${t("جلسة", "sessions")}`} /> : null}
      {duration !== null ? <ValueRow label={t("مدة الجلسة", "Session duration")} value={`${formatNumber(duration)} ${t("دقيقة", "min")}`} /> : null}
      {features.length ? <View style={styles.featureList}>{features.map((feature) => <View key={feature} style={styles.featureRow}><Icon name="check-circle" size={14} color={colors.teal} /><Text style={[styles.featureText, { color: colors.mutedForeground, writingDirection: direction }]}>{t(feature, feature === "مدرس ذكي AI" ? "AI tutor" : feature === "تسجيل الحصص" ? "Session recording" : feature === "أولوية الحجز" ? "Priority booking" : feature === "تقارير مفصلة" ? "Detailed reports" : feature === "دعم فني عبر الشات" ? "Chat support" : feature === "دعم فني عبر الشات والبريد" ? "Chat and email support" : feature === "دعم فني بأولوية" ? "Priority support" : feature)}</Text></View>)}</View> : null}
      <Pressable disabled={disabled} onPress={onChoose} style={({ pressed }) => [styles.actionButton, { backgroundColor: disabled ? colors.muted : colors.primary }, pressed && styles.pressed]}><Text style={[styles.actionText, { color: colors.primaryForeground }]}>{disabled ? t("جارٍ التحضير…", "Preparing…") : t("اختيار الباقة", "Choose plan")}</Text><Icon name={direction === "rtl" ? "arrow-left" : "arrow-right"} size={15} color={colors.primaryForeground} /></Pressable>
    </View>
  );
}

function SubscriptionsScreen({ detail }: { detail: boolean }) {
  const colors = useColors();
  const { user } = useAuth();
  const { t, locale, direction, formatNumber } = useAppPreferences();
  const revision = useRealtimeRefresh(user?.id, ["user_subscriptions"]);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [promoCode, setPromoCode] = useState("");
  const [activeExpanded, setActiveExpanded] = useState(true);
  const [endedExpanded, setEndedExpanded] = useState(false);
  const [manageBusy, setManageBusy] = useState(false);
  const query = useRemoteData<{
    plans: Row[];
    subscriptions: Row[];
    deductions: ConsumptionRecord[];
    freeTrialUsed: boolean;
    profileComplete: boolean;
  }>(["subscriptions", user?.id, detail], async () => {
    if (!supabase || !user) return { plans: [], subscriptions: [], deductions: [], freeTrialUsed: false, profileComplete: false };
    const [plansResult, subscriptionsResult, profileResult] = await Promise.all([
      supabase.from("subscription_plans").select("*").order("price", { ascending: true }),
      supabase.from("user_subscriptions").select("*").eq("user_id", user.id).order("ends_at", { ascending: true }),
      supabase.from("profiles").select("free_trial_used, full_name, phone, teaching_stage").eq("user_id", user.id).maybeSingle(),
    ]);
    if (plansResult.error) throw plansResult.error;
    if (subscriptionsResult.error) throw subscriptionsResult.error;
    const profile = profileResult.data;
    let deductions: ConsumptionRecord[] = [];
    if (detail) {
      const subscriptions = (subscriptionsResult.data ?? []) as Row[];
      const subscriptionIds = subscriptions.map((row) => text(row, "id")).filter(Boolean) as string[];
      const subscriptionById = new Map(subscriptions.map((row) => [String(row.id), row]));
      const planById = new Map(((plansResult.data ?? []) as Row[]).map((row) => [String(row.id), row]));
      // Match the web package-usage calculation: a completed booking counts
      // against the student's used minutes even when settlement detached it
      // from the original subscription row (subscription_id = NULL).
      const bookingsResult = await supabase
        .from("bookings")
        .select("id, teacher_id, subject_id, subjects(name), scheduled_at, subscription_id, status, delivery_mode, duration_minutes, instruction_duration_minutes, balance_cost_minutes, in_person_package_minutes")
        .eq("student_id", user.id)
        .eq("status", "completed")
        .order("scheduled_at", { ascending: false })
        .limit(500);
      if (bookingsResult.error) throw bookingsResult.error;
      const bookings = (bookingsResult.data ?? []) as Row[];
      if (bookings.length) {
        const bookingIds = bookings.map((booking) => String(booking.id));
        const teacherIds = [...new Set(bookings.map((booking) => text(booking, "teacher_id")).filter(Boolean))] as string[];
        const teachersNeedingSubjectFallback = [...new Set(bookings
          .filter((booking) => {
            const subject = booking.subjects;
            return !subject || typeof subject !== "object" || !text(subject as Row, "name");
          })
          .map((booking) => text(booking, "teacher_id"))
          .filter(Boolean))] as string[];
        const [sessionsResult, profilesResult, teacherProfilesResult] = await Promise.all([
          supabase.from("sessions").select("booking_id, duration_minutes, duration_seconds, deducted_minutes, short_session, started_at, ended_at").in("booking_id", bookingIds),
          teacherIds.length ? supabase.from("public_profiles").select("user_id, full_name").in("user_id", teacherIds) : Promise.resolve({ data: [], error: null }),
          teachersNeedingSubjectFallback.length
            ? supabase.from("public_teacher_profiles").select("id, user_id").in("user_id", teachersNeedingSubjectFallback)
            : Promise.resolve({ data: [], error: null }),
        ]);
        if (sessionsResult.error) throw sessionsResult.error;
        if (profilesResult.error) throw profilesResult.error;
        if (teacherProfilesResult.error) throw teacherProfilesResult.error;
        const teacherProfiles = (teacherProfilesResult.data ?? []) as Row[];
        const userIdToProfileId = new Map(teacherProfiles.map((profileRow) => [String(profileRow.user_id), String(profileRow.id)]));
        const profileIds = teacherProfiles.map((profileRow) => String(profileRow.id));
        const teacherSubjectsResult = profileIds.length
          ? await supabase.from("teacher_subjects").select("teacher_id, subjects(name)").in("teacher_id", profileIds)
          : { data: [], error: null };
        if (teacherSubjectsResult.error) throw teacherSubjectsResult.error;
        const sessionsByBooking = new Map((sessionsResult.data ?? []).map((session) => [String(session.booking_id), session as Row]));
        const namesByTeacher = new Map((profilesResult.data ?? []).map((profileRow) => [String(profileRow.user_id), text(profileRow as Row, "full_name") ?? "معلم"]));
        const subjectsByTeacher = new Map<string, string>();
        for (const subjectRow of teacherSubjectsResult.data ?? []) {
          const row = subjectRow as Row;
          const teacherProfileId = text(row, "teacher_id");
          const subject = row.subjects && typeof row.subjects === "object" ? text(row.subjects as Row, "name") : null;
          if (teacherProfileId && subject) {
            const teacherId = [...userIdToProfileId.entries()].find(([, profileId]) => profileId === teacherProfileId)?.[0];
            if (teacherId && !subjectsByTeacher.has(teacherId)) subjectsByTeacher.set(teacherId, subject);
          }
        }
        deductions = bookings.map((booking) => {
          const bookingId = String(booking.id);
          const session = sessionsByBooking.get(bookingId);
          const teacherId = text(booking, "teacher_id") ?? "";
          const nestedSubject = booking.subjects && typeof booking.subjects === "object" ? text(booking.subjects as Row, "name") : null;
          const deliveryMode = text(booking, "delivery_mode") ?? "online";
          const minutes = session
            ? number(session, "deducted_minutes") ?? (deliveryMode === "in_person" ? 0 : actualMinutes(session))
            : 0;
          const subscriptionId = text(booking, "subscription_id");
          const subscription = subscriptionId ? subscriptionById.get(subscriptionId) : undefined;
          const plan = subscription ? planById.get(String(subscription.plan_id)) : undefined;
          return {
            id: bookingId,
            subjectName: nestedSubject ?? subjectsByTeacher.get(teacherId) ?? "غير محدد",
            teacherName: namesByTeacher.get(teacherId) ?? "معلم",
            packageName: plan ? text(plan, "name_ar", "name", "title") ?? "باقة تعليمية" : "باقة تعليمية",
            deliveryMode,
            recordStatus: text(booking, "status") ?? "unknown",
            packageMinutes: number(booking, "in_person_package_minutes", "balance_cost_minutes") ?? number(session ?? {}, "deducted_minutes") ?? 0,
            reservedMinutes: deliveryMode === "in_person" ? number(booking, "in_person_package_minutes", "balance_cost_minutes") ?? 0 : 0,
            teachingMinutes: number(booking, "instruction_duration_minutes", "duration_minutes") ?? (session ? actualMinutes(session) : 0),
            actualMinutes: minutes,
            releasedMinutes: 0,
            reservationStatus: null,
            shortSession: Boolean(session && minutes > 0 && minutes < 5) || boolean(session ?? {}, "short_session") === true,
            scheduledAt: text(booking, "scheduled_at"),
            startedAt: text(session ?? {}, "started_at"),
            endedAt: text(session ?? {}, "ended_at"),
          };
        });
      }
      const creditHistoryRows = (
        await Promise.all(subscriptionIds.map(async (subscriptionId) => {
          const result = await supabase!.rpc(
            "get_my_in_person_package_credit_history" as any,
            { p_subscription_id: subscriptionId },
          );
          if (result.error) throw result.error;
          return (result.data ?? []) as Row[];
        }))
      ).flat();
      if (creditHistoryRows.length) {
        const ledgerBookingIds = new Set(
          creditHistoryRows.map((row) => text(row, "booking_id")).filter(Boolean) as string[],
        );
        const existingByBooking = new Map(deductions.map((record) => [record.id, record]));
        const ledgerRecords: ConsumptionRecord[] = creditHistoryRows.map((row) => {
          const bookingId = text(row, "booking_id");
          const existing = bookingId ? existingByBooking.get(bookingId) : undefined;
          const reservationStatus = text(row, "reservation_status");
          const subscriptionId = text(row, "subscription_id");
          const subscription = subscriptionId ? subscriptionById.get(subscriptionId) : undefined;
          const plan = subscription ? planById.get(String(subscription.plan_id)) : undefined;
          const reservedMinutes = number(row, "reserved_minutes") ?? 0;
          const consumedMinutes = number(row, "consumed_minutes") ?? 0;
          const releasedMinutes = number(row, "released_minutes") ?? 0;
          return {
            ...existing,
            id: bookingId ?? `in-person-reservation:${text(row, "reservation_id") ?? ""}`,
            subjectName: text(row, "subject_name") ?? existing?.subjectName ?? "غير محدد",
            teacherName: text(row, "teacher_name") ?? existing?.teacherName ?? "معلم",
            packageName: plan ? text(plan, "name_ar", "name", "title") ?? "باقة تعليمية" : "باقة تعليمية",
            deliveryMode: "in_person",
            recordStatus: text(row, "booking_status") ?? existing?.recordStatus ?? reservationStatus ?? "unknown",
            packageMinutes: reservedMinutes,
            reservedMinutes,
            teachingMinutes: number(row, "instruction_duration_minutes") ?? existing?.teachingMinutes ?? 0,
            actualMinutes: consumedMinutes,
            releasedMinutes,
            reservationStatus,
            shortSession: false,
            scheduledAt: text(row, "scheduled_at") ?? existing?.scheduledAt ?? text(row, "created_at"),
            startedAt: existing?.startedAt ?? null,
            endedAt: existing?.endedAt ?? null,
          };
        });
        deductions = [
          ...deductions.filter((record) => !(record.deliveryMode === "in_person" && ledgerBookingIds.has(record.id))),
          ...ledgerRecords,
        ].sort((a, b) => {
          const aTime = Date.parse(a.scheduledAt ?? a.startedAt ?? "");
          const bTime = Date.parse(b.scheduledAt ?? b.startedAt ?? "");
          return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0);
        });
      }
    }
    return {
      plans: (plansResult.data ?? []) as Row[],
      subscriptions: (subscriptionsResult.data ?? []) as Row[],
      deductions,
      freeTrialUsed: profile?.free_trial_used === true,
      profileComplete: Boolean(profile?.full_name && profile?.phone && profile?.teaching_stage),
    };
  }, revision);
  const activeRows = (query.data?.subscriptions ?? []).filter((row) => subscriptionStatus(row) === "فعال");
  const endedRows = (query.data?.subscriptions ?? []).filter((row) => subscriptionStatus(row) !== "فعال");
  const active = activeRows[0];
  const planById = new Map((query.data?.plans ?? []).map((plan) => [String(plan.id), plan]));
  const activePlan = active ? planById.get(String(active.plan_id)) : undefined;
  const aggregateRemainingMinutes = activeRows.reduce((sum, row) => sum + (number(row, "remaining_minutes") ?? 0), 0);
  const aggregateRemainingSessions = activeRows.reduce((sum, row) => sum + (number(row, "sessions_remaining") ?? 0), 0);
  const aggregateTotalMinutes = activeRows.reduce((sum, row) => sum + totalMinutesForSubscription(row, planById.get(String(row.plan_id))), 0);
  const usedMinutes = Math.max(0, aggregateTotalMinutes - aggregateRemainingMinutes);
  const usagePercent = aggregateTotalMinutes > 0 ? Math.min(100, (usedMinutes / aggregateTotalMinutes) * 100) : 0;
  const overallStatus = query.data ? subscriptionStatus(active ?? null) : null;

  const checkout = async (plan: Row) => {
    if (!supabase) return;
    const planId = plan.id === null || plan.id === undefined ? null : String(plan.id);
    if (!planId) return;
    const price = number(plan, "price") ?? 0;
    if (!query.data?.profileComplete) {
      Alert.alert(
        "أكمل بياناتك أولاً",
        "تحتاج المنصة إلى الاسم ورقم الجوال والمرحلة الدراسية قبل بدء الاشتراك.",
        [
          { text: "لاحقاً", style: "cancel" },
          {
            text: "فتح الملف",
            onPress: () => {
              void Linking.openURL("https://ajyalalmaerifa.com/complete-profile?redirect=%2Fpricing").catch(() => undefined);
            },
          },
        ],
      );
      return;
    }
    if (price <= 0 && query.data?.freeTrialUsed) {
      Alert.alert("الباقة المجانية مستخدمة", "لا يمكن تفعيل الباقة المجانية أكثر من مرة.");
      return;
    }
    setCheckoutBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke("create-checkout", {
        body: {
          plan_id: planId,
          success_url: "https://ajyalalmaerifa.com/payment-success",
          cancel_url: "https://ajyalalmaerifa.com/pricing?payment=cancelled",
          promo_code: promoCode.trim() || undefined,
        },
      });
      if (error) throw error;
      if (data && typeof data.error === "string") throw new Error(data.error);
      if (data && data.free === true && data.activated === true) {
        Alert.alert("تم تفعيل الباقة", "تمت إضافة الباقة المجانية إلى حسابك.");
        await query.reload();
        router.replace("/(tabs)");
        return;
      }
      const url = data && typeof data.url === "string" ? data.url : null;
      if (!url) throw new Error("لم تُرجع المنصة رابط الدفع");
      await Linking.openURL(url);
    } catch (error) {
      Alert.alert("تعذر بدء الاشتراك", error instanceof Error ? error.message : "تحقق من اتصالك وحاول مرة أخرى.");
    } finally {
      setCheckoutBusy(false);
    }
  };

  const autoRenewOn = active ? boolean(active, "auto_renew") !== false : false;

  const manageSubscription = (action: "cancel" | "resume") => {
    const sb = supabase;
    if (!sb || manageBusy) return;
    const isCancel = action === "cancel";
    Alert.alert(
      isCancel ? t("إيقاف التجديد التلقائي؟", "Stop auto-renewal?") : t("تفعيل التجديد التلقائي؟", "Enable auto-renewal?"),
      isCancel
        ? t("لن يتم خصم أي مبلغ تلقائياً بعد الآن. ستبقى دقائقك المتبقية متاحة حتى استخدامها.", "No amount will be charged automatically. Your remaining minutes stay usable until consumed.")
        : t("سيتم تفعيل التجديد التلقائي لباقتك.", "Auto-renewal will be enabled for your plan."),
      [
        { text: t("تراجع", "Back"), style: "cancel" },
        {
          text: isCancel ? t("نعم، إيقاف التجديد", "Yes, stop renewal") : t("نعم، تفعيل", "Yes, enable"),
          style: isCancel ? "destructive" : "default",
          onPress: () => {
            void (async () => {
              setManageBusy(true);
              try {
                const { data, error } = await sb.functions.invoke("manage-subscription", { body: { action } });
                if (error) throw error;
                if (data && typeof data.error === "string") throw new Error(data.error);
                Alert.alert(isCancel ? t("تم إيقاف التجديد التلقائي", "Auto-renewal stopped") : t("تم تفعيل التجديد التلقائي", "Auto-renewal enabled"));
                await query.reload();
              } catch (error) {
                Alert.alert(t("تعذر تحديث الاشتراك", "Could not update subscription"), error instanceof Error ? error.message : t("حاول مرة أخرى.", "Try again."));
              } finally {
                setManageBusy(false);
              }
            })();
          },
        },
      ],
    );
  };

  return (
    <Screen>
      <SectionHeader eyebrow={detail ? t("تفاصيل خطتك", "Plan details") : t("خطتك التعليمية", "Your learning plan")} title={detail ? t("رصيد الباقة", "Plan balance") : t("الباقات والاشتراكات", "Plans and subscriptions")} avatarText={user?.email?.slice(0, 1)} />
      <View style={[styles.hero, { backgroundColor: colors.primary }]}>
        <View style={[styles.heroIcon, { backgroundColor: colors.goldSoft }]}><Icon name="award" size={22} color={colors.accentForeground} /></View>
         <View style={styles.heroCopy}><Text style={[styles.heroEyebrow, { color: colors.tint, writingDirection: direction }]}>{t("بيانات من حساب المنصة", "Data from your platform account")}</Text><Text style={[styles.heroTitle, { color: colors.primaryForeground, writingDirection: direction }]}>{detail ? t("خطتك الحالية", "Your current plan") : t("اختر ما يناسب هدفك", "Choose what fits your goal")}</Text><Text style={[styles.heroBody, { color: colors.tint, writingDirection: direction }]}>{t("المعلومات المعروضة متزامنة من Supabase مباشرة.", "This information syncs directly from Supabase.")}</Text></View>
      </View>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
         <View style={[styles.cardTop, direction === "rtl" && { flexDirection: "row-reverse" }]}><Text style={[styles.cardTitle, { color: colors.foreground, writingDirection: direction }]}>{activePlan ? text(activePlan, "name", "name_en", "name_ar") ?? t("الاشتراك الحالي", "Current plan") : query.data ? t("لا يوجد اشتراك فعال", "No active plan") : t("جارٍ تحميل بيانات الاشتراك…", "Loading subscription…")}</Text>{overallStatus ? <Text style={[styles.badge, statusStyle(overallStatus, colors)]}>{t(overallStatus, overallStatus === "فعال" ? "Active" : overallStatus === "منتهي" ? "Ended" : overallStatus === "موقوف" ? "Paused" : "Not subscribed")}</Text> : <Text style={[styles.badge, { color: colors.mutedForeground, backgroundColor: colors.background }]}>{t("جارٍ التحميل…", "Loading…")}</Text>}</View>
          {activeRows.length ? <><ValueRow label={t("الجلسات المتبقية", "Sessions remaining")} value={`${formatNumber(aggregateRemainingSessions)} ${t("جلسة", "sessions")}`} /><ValueRow label={t("الدقائق المتبقية", "Minutes remaining")} value={`${formatNumber(aggregateRemainingMinutes)} ${t("دقيقة", "min")}`} /><ValueRow label={t("تاريخ البداية", "Start date")} value={dateLabel(text(active, "starts_at", "created_at"), locale)} /><ValueRow label={t("صلاحية الدقائق", "Minute validity")} value={t("مفتوحة ما دام الرصيد متاحًا", "Open while balance remains")} /></> : query.data ? <Text style={[styles.cardBody, { color: colors.mutedForeground, writingDirection: direction }]}>{t("يمكنك اختيار إحدى الباقات المتاحة للبدء في حجز الجلسات.", "Choose one of the available plans to start booking sessions.")}</Text> : null}
      </View>
      {detail && query.data && activeRows.length ? (
        <View style={[styles.usageCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={[styles.cardTop, direction === "rtl" && { flexDirection: "row-reverse" }]}>
             <Text style={[styles.cardTitle, { color: colors.foreground, writingDirection: direction }]}>{t("تفاصيل الاستهلاك", "Usage details")}</Text>
            <Icon name="trending-up" size={18} color={colors.teal} />
          </View>
          <View style={styles.usageStats}>
            <View style={[styles.usageStat, { backgroundColor: colors.background }]}>
              <Text style={[styles.usageNumber, { color: colors.foreground }]}>{minutesLabel(aggregateTotalMinutes, t, formatNumber)}</Text>
              <Text style={[styles.usageLabel, { color: colors.mutedForeground }]}>{t("إجمالي الباقة", "Plan total")}</Text>
            </View>
            <View style={[styles.usageStat, { backgroundColor: colors.background }]}>
              <Text style={[styles.usageNumber, { color: colors.destructive }]}>{minutesLabel(usedMinutes, t, formatNumber)}</Text>
              <Text style={[styles.usageLabel, { color: colors.mutedForeground }]}>{t("مستخدمة", "Used")}</Text>
            </View>
            <View style={[styles.usageStat, { backgroundColor: colors.tealSoft }]}>
              <Text style={[styles.usageNumber, { color: colors.teal }]}>{minutesLabel(aggregateRemainingMinutes, t, formatNumber)}</Text>
              <Text style={[styles.usageLabel, { color: colors.mutedForeground }]}>{t("متبقية", "Remaining")}</Text>
            </View>
          </View>
          <View style={[styles.progressTrack, { backgroundColor: colors.background }, direction === "rtl" && { flexDirection: "row-reverse" }]}>
            <View style={[styles.progressFill, { width: `${usagePercent}%`, backgroundColor: colors.teal }]} />
          </View>
          <View style={[styles.usageCaption, direction === "rtl" && { flexDirection: "row-reverse" }]}>
             <Text style={[styles.cardBody, { color: colors.mutedForeground, marginTop: 0 }]}>{formatNumber(Math.round(usagePercent))}% {t("مستخدم", "used")}</Text>
             <Text style={[styles.cardBody, { color: colors.mutedForeground, marginTop: 0 }]}>{t("الاستهلاك الفعلي بعد الجلسات المكتملة", "Actual usage after completed sessions")}</Text>
          </View>
        </View>
      ) : null}
      {detail && activeRows.length ? (
        <View style={[styles.promoCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.cardTop}>
            <Text style={[styles.promoLabel, { color: colors.foreground, writingDirection: direction }]}>{t("إدارة الاشتراك", "Manage subscription")}</Text>
            <Text style={[styles.badge, autoRenewOn ? { backgroundColor: colors.tealSoft, color: colors.teal } : { backgroundColor: colors.goldSoft, color: colors.accentForeground }]}>{autoRenewOn ? t("التجديد التلقائي مُفعّل", "Auto-renewal on") : t("التجديد متوقف", "Renewal stopped")}</Text>
          </View>
          <Text style={[styles.cardBody, { color: colors.mutedForeground, writingDirection: direction }]}>
            {autoRenewOn
              ? t("عند إيقاف التجديد لن يتم خصم أي مبلغ تلقائياً، وستبقى دقائقك المتبقية متاحة حتى استخدامها.", "If you stop renewal, no amount is charged automatically and your remaining minutes stay usable until consumed.")
              : t("التجديد التلقائي متوقف. ستبقى دقائقك المتبقية متاحة حتى استخدامها، ويمكنك تجديد الباقة يدوياً في أي وقت.", "Auto-renewal is off. Your remaining minutes stay usable, and you can renew manually anytime.")}
          </Text>
          <Pressable
            disabled={manageBusy}
            onPress={() => manageSubscription(autoRenewOn ? "cancel" : "resume")}
            style={({ pressed }) => [styles.actionButton, { backgroundColor: autoRenewOn ? colors.destructive : colors.primary, opacity: manageBusy ? 0.6 : 1 }, pressed && styles.pressed]}
          >
            <Text style={[styles.actionText, { color: colors.primaryForeground }]}>
              {manageBusy ? t("جارٍ التحديث…", "Updating…") : autoRenewOn ? t("إيقاف التجديد التلقائي", "Stop auto-renewal") : t("إعادة تفعيل التجديد التلقائي", "Resume auto-renewal")}
            </Text>
            <Icon name={autoRenewOn ? "x-circle" : "refresh-cw"} size={15} color={colors.primaryForeground} />
          </Pressable>
        </View>
      ) : null}
      {!detail ? (
        <View style={[styles.promoCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.promoLabel, { color: colors.foreground, writingDirection: direction }]}>{t("لديك رمز ترويجي؟", "Have a promo code?")}</Text>
          <TextInput
            value={promoCode}
            onChangeText={setPromoCode}
            placeholder={t("أدخل الرمز اختيارياً", "Enter code (optional)")}
            placeholderTextColor={colors.mutedForeground}
            autoCapitalize="characters"
            style={[styles.promoInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.background }]}
          />
        </View>
      ) : null}
      <SectionHeading title={detail ? t("السجل المرتبط", "Linked history") : t("الباقات المتاحة", "Available plans")} />
      <StateBlock loading={query.loading} error={query.error} empty={detail ? !query.data?.subscriptions.length : !query.data?.plans.length} onRetry={query.reload} />
      {!query.loading && !query.error && !detail ? query.data?.plans.map((plan) => <PlanCard key={String(plan.id)} plan={plan} disabled={checkoutBusy} onChoose={() => { void checkout(plan); }} />) : null}
      {!query.loading && !query.error && detail ? (
        <View style={styles.subscriptionSections}>
          <SubscriptionSection title={t("الباقات النشطة", "Active plans")} count={activeRows.length} expanded={activeExpanded} onToggle={() => setActiveExpanded((value) => !value)}>
            {activeExpanded ? activeRows.map((subscription) => <SubscriptionRow key={String(subscription.id)} subscription={subscription} plan={planById.get(String(subscription.plan_id))} locale={locale} t={t} formatNumber={formatNumber} />) : null}
          </SubscriptionSection>
          <SubscriptionSection title={t("الباقات المنتهية", "Ended plans")} count={endedRows.length} expanded={endedExpanded} onToggle={() => setEndedExpanded((value) => !value)}>
            {endedExpanded ? endedRows.map((subscription) => <SubscriptionRow key={String(subscription.id)} subscription={subscription} plan={planById.get(String(subscription.plan_id))} locale={locale} t={t} formatNumber={formatNumber} />) : null}
          </SubscriptionSection>
        </View>
      ) : null}
      {detail && !query.loading && !query.error && query.data ? (
        <>
           <SectionHeading title={t("الاستهلاك حسب الجلسات", "Usage by session")} />
           {!query.data.deductions.length ? (
              <EmptyState icon="clock" title={t("لا توجد جلسات مرتبطة بالباقة", "No sessions linked to this plan")} body={t("ستظهر هنا الجلسات المحجوزة والمكتملة والمبالغ المستردة من سجل المنصة.", "Reserved, completed, and refunded sessions from your platform history will appear here.")} />
          ) : query.data.deductions.map((record) => (
            <View key={record.id} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <View style={styles.cardTop}>
                <View style={[styles.iconBox, { backgroundColor: record.shortSession ? colors.background : colors.tealSoft }]}>
                  <Icon name="book-open" size={18} color={record.shortSession ? colors.mutedForeground : colors.teal} />
                </View>
                <View style={styles.consumptionTitle}>
                  <Text style={[styles.cardTitle, { color: colors.foreground }]}>{record.subjectName}</Text>
                  <Text style={[styles.cardBody, { color: colors.mutedForeground, marginTop: 3 }]}>{record.teacherName}</Text>
                   <Text style={[styles.cardBody, { color: colors.mutedForeground, marginTop: 3 }]}>{record.packageName}</Text>
                </View>
                {record.deliveryMode === "in_person" && record.reservationStatus ? (
                   <Text style={[styles.badge, { color: colors.teal, backgroundColor: colors.tealSoft }]}>
                     {record.reservationStatus === "released"
                       ? t("مستردة", "Refunded")
                       : record.reservationStatus === "consumed"
                         ? t("مستهلكة", "Consumed")
                         : record.reservationStatus === "partially_settled"
                           ? t("تسوية جزئية", "Partially settled")
                           : t("محجوزة", "Reserved")}
                   </Text>
                ) : record.shortSession ? (
                   <Text style={[styles.badge, { color: colors.mutedForeground, backgroundColor: colors.background }]}>{t("لم تُحتسب", "Not counted")}</Text>
                ) : (
                   <Text style={[styles.deductionAmount, { color: colors.destructive }]}>-{formatNumber(record.actualMinutes)} {t("د", "min")}</Text>
                )}
              </View>
               <ValueRow label={t("موعد الجلسة", "Session time")} value={dateTimeLabel(record.scheduledAt ?? record.startedAt, locale)} />
               <ValueRow label={t("نوع الجلسة", "Session type")} value={record.deliveryMode === "in_person" ? t("حضوري", "In person") : t("أونلاين", "Online")} />
               <ValueRow label={t("حالة الحجز", "Booking status")} value={record.recordStatus === "completed" ? t("مكتملة", "Completed") : record.recordStatus === "confirmed" ? t("مؤكدة", "Confirmed") : record.recordStatus === "cancelled" ? t("ملغاة", "Cancelled") : record.recordStatus === "pending" ? t("قيد الانتظار", "Pending") : record.recordStatus} />
               <ValueRow label={t("مدة التدريس", "Teaching duration")} value={`${formatNumber(record.teachingMinutes)} ${t("دقيقة", "min")}`} />
               {record.deliveryMode === "in_person" ? (
                 <>
                   <ValueRow label={t("الدقائق المحجوزة", "Minutes reserved")} value={`${formatNumber(record.reservedMinutes)} ${t("دقيقة", "min")}`} />
                   <ValueRow label={t("الدقائق المستهلكة من الرصيد", "Credit minutes consumed")} value={`${formatNumber(record.actualMinutes)} ${t("دقيقة", "min")}`} />
                   <ValueRow label={t("الدقائق المستردة", "Minutes refunded")} value={`${formatNumber(record.releasedMinutes)} ${t("دقيقة", "min")}`} />
                 </>
               ) : (
                 <>
                   <ValueRow label={t("دقائق الباقة", "Plan minutes")} value={`${formatNumber(record.packageMinutes)} ${t("دقيقة", "min")}`} />
                   <ValueRow label={t("الدقائق المخصومة", "Minutes deducted")} value={`${formatNumber(record.actualMinutes)} ${t("دقيقة", "min")}`} />
                   <ValueRow label={t("حالة الاستهلاك", "Usage status")} value={record.shortSession ? t("أقل من 5 دقائق", "Under 5 minutes") : record.actualMinutes > 0 ? t("تم الاستهلاك", "Consumed") : t(record.recordStatus, record.recordStatus)} />
                   {record.shortSession ? <Text style={[styles.cardBody, { color: colors.mutedForeground, writingDirection: direction }]}>{t("الجلسة أقل من 5 دقائق، لذلك لم يتم الخصم من الباقة.", "The session was under 5 minutes, so no plan minutes were deducted.")}</Text> : null}
                 </>
               )}
            </View>
          ))}
        </>
      ) : null}
    </Screen>
  );
}

function SubscriptionSection({ title, count, expanded, onToggle, children }: { title: string; count: number; expanded: boolean; onToggle: () => void; children: React.ReactNode }) {
  const colors = useColors();
  const { direction, formatNumber } = useAppPreferences();
  return <View style={styles.subscriptionSection}>
    <Pressable onPress={onToggle} style={[styles.subscriptionHeader, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Icon name={expanded ? "chevron-up" : "chevron-down"} size={17} color={colors.mutedForeground} />
      <Text style={[styles.subscriptionHeaderText, { color: colors.foreground, writingDirection: direction }]}>{title} ({formatNumber(count)})</Text>
    </Pressable>
    {children}
  </View>;
}

function SubscriptionRow({ subscription, plan, locale, t, formatNumber }: {
  subscription: Row;
  plan?: Row;
  locale: "ar-SA" | "en-US";
  t: (arabic: string, english: string) => string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
}) {
  const colors = useColors();
  const status = subscriptionStatus(subscription);
  return <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
    <View style={styles.cardTop}>
      <Text style={[styles.cardTitle, { color: colors.foreground, writingDirection: locale === "ar-SA" ? "rtl" : "ltr" }]}>{plan ? text(plan, "name", "name_en", "name_ar") ?? t("اشتراك", "Subscription") : t("اشتراك", "Subscription")}</Text>
      <Text style={[styles.badge, statusStyle(status, colors)]}>{t(status, status === "فعال" ? "Active" : status === "منتهي" ? "Ended" : status === "موقوف" ? "Paused" : "Not subscribed")}</Text>
    </View>
    <ValueRow label={t("الجلسات المتبقية", "Sessions remaining")} value={`${formatNumber(number(subscription, "sessions_remaining") ?? 0)} ${t("جلسة", "sessions")}`} />
    <ValueRow label={t("الدقائق المتبقية", "Minutes remaining")} value={`${formatNumber(number(subscription, "remaining_minutes") ?? 0)} ${t("دقيقة", "min")}`} />
    <ValueRow label={t("تاريخ البداية", "Start date")} value={dateLabel(text(subscription, "starts_at", "created_at"), locale)} />
    <ValueRow label={t("صلاحية الدقائق", "Minute validity")} value={t("مفتوحة ما دام الرصيد متاحًا", "Open while balance remains")} />
  </View>;
}

function InvoiceRow({ row }: { row: Row }) {
  const colors = useColors();
  const { t, direction, locale, formatNumber } = useAppPreferences();
  const documentUrl = urlFromRow(row, "pdf_url", "pdfUrl", "invoice_url", "download_url");
  const qrUrl = urlFromRow(row, "qr_url", "qrUrl");
  const open = async (url: string | null) => {
    if (!url) return;
    await Linking.openURL(url);
  };
  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={styles.cardTop}>
        <Text style={[styles.price, { color: colors.primary }]}>{money(number(row, "total_amount", "amount", "net_amount"))}</Text>
        <Text style={[styles.badge, { color: colors.teal, backgroundColor: colors.tealSoft }]}>
          {text(row, "zatca_status") ?? t("مسجلة", "Recorded")}
        </Text>
      </View>
      <Text style={[styles.cardTitle, { color: colors.foreground }]}>
        {text(row, "invoice_number") ?? t("فاتورة", "Invoice")}
      </Text>
      <ValueRow label={t("التاريخ", "Date")} value={dateLabel(text(row, "issued_at", "created_at"), locale)} />
      <ValueRow label={t("صافي المبلغ", "Net amount")} value={money(number(row, "net_amount"))} />
      <ValueRow label={t("ضريبة القيمة المضافة", "VAT")} value={money(number(row, "vat_amount"))} />
      <ValueRow label={t("العملة", "Currency")} value={text(row, "currency") ?? "—"} />
      {number(row, "hours_purchased") !== null ? <ValueRow label={t("الساعات المشتراة", "Hours purchased")} value={`${formatNumber(number(row, "hours_purchased") ?? 0)} ${t("ساعة", "hours")}`} /> : null}
      {text(row, "qr_code") ? <ValueRow label={t("بيانات QR", "QR data")} value={t("محفوظة في الفاتورة", "Saved in invoice")} /> : null}
      {documentUrl || qrUrl ? (
        <View style={styles.invoiceActions}>
          {documentUrl ? (
            <Pressable onPress={() => void open(documentUrl)} style={[styles.invoiceAction, { backgroundColor: colors.primary }]}>
              <Icon name="download" size={15} color={colors.primaryForeground} />
              <Text style={[styles.invoiceActionText, { color: colors.primaryForeground, writingDirection: direction }]}>{t("فتح المستند", "Open document")}</Text>
            </Pressable>
          ) : null}
          {qrUrl ? (
            <Pressable onPress={() => void open(qrUrl)} style={[styles.invoiceAction, { backgroundColor: colors.tealSoft }]}>
              <Icon name="file-text" size={15} color={colors.teal} />
              <Text style={[styles.invoiceActionText, { color: colors.teal, writingDirection: direction }]}>{t("فتح QR", "Open QR")}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function InvoicesScreen() {
  const colors = useColors();
  const { user } = useAuth();
  const { t, direction } = useAppPreferences();
  const revision = useRealtimeRefresh(user?.id, ["invoices"]);
  const query = useRemoteData<Row[]>(["invoices", user?.id], async () => {
    if (!supabase || !user) return [];
    const invoicesResult = await supabase
      .from("invoices")
      .select("*")
      .eq("student_id", user.id)
      .order("issued_at", { ascending: false });
    if (invoicesResult.error) throw invoicesResult.error;
    return (invoicesResult.data ?? []) as Row[];
  }, revision);
  return (
    <Screen>
      <SectionHeader eyebrow={t("سجل الفواتير", "Invoice history")} title={t("الفواتير", "Invoices")} avatarText={user?.email?.slice(0, 1)} />
      <View style={[styles.hero, { backgroundColor: colors.primary }]}>
        <View style={[styles.heroIcon, { backgroundColor: colors.goldSoft }]}><Icon name="file-text" size={22} color={colors.accentForeground} /></View>
        <View style={styles.heroCopy}>
          <Text style={[styles.heroEyebrow, { color: colors.tint, writingDirection: direction }]}>{t("الفواتير الصادرة", "Issued invoices")}</Text>
          <Text style={[styles.heroTitle, { color: colors.primaryForeground, writingDirection: direction }]}>{t("فواتيرك الرسمية من المنصة", "Your official platform invoices")}</Text>
          <Text style={[styles.heroBody, { color: colors.tint, writingDirection: direction }]}>{t("يعرض هذا السجل الفواتير الصادرة والمرتبطة بحسابك فقط.", "This history shows only issued invoices linked to your account.")}</Text>
        </View>
      </View>
      <SectionHeading title={t("آخر الفواتير", "Latest invoices")} />
      <StateBlock loading={query.loading} error={query.error} empty={!query.data?.length} onRetry={query.reload} />
      {!query.loading && !query.error ? query.data?.map((row) => <InvoiceRow key={String(row.id)} row={row} />) : null}
    </Screen>
  );
}

function WalletScreen() {
  const colors = useColors();
  const { user } = useAuth();
  const { role } = useAjyal();
  const { t, direction, locale, formatNumber } = useAppPreferences();
  const revision = useRealtimeRefresh(user?.id, ["wallets", "wallet_transactions", "teacher_earnings", "withdrawal_requests", "teacher_payments"]);
  const query = useRemoteData(["wallet", user?.id, role], async () => {
    if (role !== "teacher" || !supabase || !user) return { wallet: null, transactions: [], earnings: [], earningsSummary: null, earningsBalanceError: null };
    const [walletResult, transactionsResult, earningsResult, withdrawalSummaryResult] = await Promise.all([
      supabase.from("wallets").select("*").eq("user_id", user.id).maybeSingle(),
      supabase.from("wallet_transactions").select("*").eq("user_id", user.id).order("created_at", { ascending: false }),
      supabase.from("teacher_earnings").select("*").eq("teacher_id", user.id).order("created_at", { ascending: false }),
      supabase.rpc("get_teacher_withdrawal_summary" as any, { _teacher_id: user.id }),
    ]);
    if (walletResult.error) throw walletResult.error;
    if (transactionsResult.error) throw transactionsResult.error;
    if (earningsResult.error) throw earningsResult.error;
    const withdrawalSummary = Array.isArray(withdrawalSummaryResult.data)
      ? (withdrawalSummaryResult.data[0] as Row | undefined) ?? null
      : withdrawalSummaryResult.data as Row | null;
    const earningsSummary = withdrawalSummary
      ? { available_balance: withdrawalSummary.online_available }
      : null;
    return {
      wallet: walletResult.data as Row | null,
      transactions: (transactionsResult.data ?? []) as Row[],
      earnings: (earningsResult.data ?? []) as Row[],
      earningsSummary,
      earningsBalanceError: withdrawalSummaryResult.error?.message ?? null,
    };
  }, revision);
  useEffect(() => {
    if (role !== "teacher") return undefined;
    const interval = setInterval(() => { void query.reload(); }, 60_000);
    return () => clearInterval(interval);
  }, [query.reload, role]);
  if (role !== "teacher") {
    return <Screen><SectionHeader eyebrow={t("صلاحيات الحساب", "Account access")} title={t("المحفظة والأرباح", "Wallet and earnings")} avatarText={user?.email?.slice(0, 1)} /><EmptyState icon="lock" title={t("هذه الصفحة للمعلم فقط", "Teachers only")} body={t("لا يمكن الوصول إلى بيانات المحفظة من حساب الطالب.", "Student accounts cannot access wallet data.")} /></Screen>;
  }
  const groupedEarnings = groupTeacherEarningsByMonthAndType(query.data?.earnings ?? []);
  const earningStatusLabel = (statuses: Set<string>) => {
    if (statuses.size !== 1) return statuses.size > 1 ? t("حالات متعددة", "Multiple statuses") : "—";
    const status = [...statuses][0];
    if (status === "confirmed") return t("مؤكدة", "Confirmed");
    if (status === "pending") return t("قيد المراجعة", "Pending");
    if (status === "paid") return t("مدفوعة", "Paid");
    if (status === "rejected") return t("مرفوضة", "Rejected");
    return status;
  };
  const hasRows = Boolean(query.data?.wallet || query.data?.transactions.length || query.data?.earnings.length || query.data?.earningsSummary);
  return (
    <Screen>
      <SectionHeader eyebrow={t("إدارة دخلك التعليمي", "Manage your teaching income")} title={t("المحفظة والأرباح", "Wallet and earnings")} avatarText={user?.email?.slice(0, 1)} />
      <View style={[styles.hero, { backgroundColor: colors.primary }]}>
        <View style={[styles.heroIcon, { backgroundColor: colors.goldSoft }]}><Icon name="credit-card" size={22} color={colors.accentForeground} /></View>
        <View style={styles.heroCopy}>
          <Text style={[styles.heroEyebrow, { color: colors.tint, writingDirection: direction }]}>{t("حساب المعلم", "Teacher account")}</Text>
          <Text style={[styles.heroTitle, { color: colors.primaryForeground, writingDirection: direction }]}>{t("رصيدك وحركتك المالية", "Your balance and financial activity")}</Text>
          <Text style={[styles.heroBody, { color: colors.tint, writingDirection: direction }]}>{t("يعرض رصيد السحب والأرباح المسجلة في المنصة.", "Shows your withdrawable balance and earnings recorded on the platform.")}</Text>
        </View>
      </View>
      <StateBlock loading={query.loading} error={query.error} empty={!hasRows} onRetry={query.reload} />
      {query.data?.earningsBalanceError ? (
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.cardBody, { color: colors.destructive }]}>{t("تعذر تحميل رصيد الأرباح من المنصة", "Could not load the platform earnings balance")}: {query.data.earningsBalanceError}</Text>
        </View>
      ) : null}
      {query.data?.earningsSummary ? (
        <View style={[styles.balanceCard, { backgroundColor: colors.tealSoft, borderColor: colors.border }]}>
          <Text style={[styles.balanceLabel, { color: colors.mutedForeground }]}>{t("الرصيد المتاح للسحب", "Available for withdrawal")}</Text>
          <Text style={[styles.balance, { color: colors.teal }]}>{money(getAvailableTeacherBalance(query.data.earningsSummary))}</Text>
        </View>
      ) : null}
      {query.data?.wallet ? (
        <View style={[styles.balanceCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.balanceLabel, { color: colors.mutedForeground }]}>{t("رصيد المحفظة", "Wallet balance")}</Text>
          <Text style={[styles.balance, { color: colors.foreground }]}>{money(number(query.data.wallet, "balance", "available_balance", "current_balance"))}</Text>
        </View>
      ) : null}
      <SectionHeading title={t("الأرباح حسب الشهر والنوع", "Earnings by month and type")} />
      {query.data ? groupedEarnings.length ? groupedEarnings.map((item) => (
        <View key={`${item.month}:${item.earningType}`} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.cardTop}>
            <Text style={[styles.price, { color: item.earningType === "deduction" ? colors.destructive : colors.teal }]}>{money(item.amount)}</Text>
            <Text style={[styles.badge, { color: colors.mutedForeground }]}>{item.earningType === "bonus" ? t("مكافأة", "Bonus") : item.earningType === "deduction" ? t("خصم", "Deduction") : t("تحويل شهري", "Monthly transfer")}</Text>
          </View>
          <Text style={[styles.cardTitle, { color: colors.foreground }]}>{item.month}</Text>
          <Text style={[styles.cardBody, { color: colors.mutedForeground }]}>
            {item.hours > 0 ? `${formatNumber(item.hours)} ${t("ساعة", "hours")} · ` : ""}
            {earningStatusLabel(item.statuses)}
          </Text>
        </View>
      )) : <EmptyState icon="briefcase" title={t("لا توجد أرباح مسجلة", "No earnings recorded")} body={t("ستظهر التحويلات الشهرية والمكافآت والخصومات هنا.", "Monthly transfers, bonuses, and deductions will appear here.")} /> : null}
      <Pressable onPress={() => router.push("/teacher-withdrawals")} style={[styles.card, { backgroundColor: colors.navySoft, borderColor: colors.border }]}>
        <Text style={[styles.cardTitle, { color: colors.primary, textAlign: "center" }]}>{t("عرض طلبات السحب والمدفوعات", "View withdrawal requests and payments")}</Text>
      </Pressable>
      <SectionHeading title={t("آخر الحركات", "Latest activity")} />
      {query.data?.transactions.map((row) => (
        <View key={`tx-${String(row.id)}`} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.cardTop}>
            <Text style={[styles.price, { color: row.type === "debit" ? colors.destructive : colors.teal }]}>{money(number(row, "amount", "amount_sar"))}</Text>
            <Text style={[styles.badge, { color: colors.mutedForeground }]}>{text(row, "type", "transaction_type") ?? t("حركة", "Transaction")}</Text>
          </View>
          <Text style={[styles.cardTitle, { color: colors.foreground }]}>{text(row, "description", "reason") ?? t("حركة مالية", "Financial transaction")}</Text>
          <Text style={[styles.cardBody, { color: colors.mutedForeground }]}>{dateLabel(text(row, "created_at"), locale)}</Text>
        </View>
      ))}
    </Screen>
  );
}

async function resolveRecordingUrl(url: string | null) {
  if (!url) return null;
  let target = url;
  const path = getSessionRecordingObjectPath(url);
  if (path) {
    if (!supabase) throw new Error("Supabase is unavailable for private recording playback");
    const { data, error } = await supabase.storage.from("session-recordings").createSignedUrl(path, 3600);
    if (error) throw error;
    if (!data?.signedUrl) throw new Error("Recording URL was not created");
    target = data.signedUrl;
  }
  return target;
}

function RecordingPlayerModal({
  visible,
  url,
  title,
  error,
  onClose,
  onRetry,
}: {
  visible: boolean;
  url: string | null;
  title: string;
  error?: string | null;
  onClose: () => void;
  onRetry: () => void;
}) {
  const colors = useColors();
  const { t, direction } = useAppPreferences();

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.videoModalBackdrop, { backgroundColor: `${colors.tint}E8` }]}>
        <View style={[styles.videoModalCard, { backgroundColor: colors.card }]}>
          <View style={styles.videoModalHeader}>
            <View style={styles.videoModalCopy}>
              <Text style={[styles.videoModalTitle, { color: colors.foreground, writingDirection: direction }]}>{title}</Text>
              <Text style={[styles.videoModalSubtitle, { color: colors.mutedForeground, writingDirection: direction }]}>
                {t("تشغيل داخل التطبيق", "Playing inside the app")}
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.videoModalClose} accessibilityLabel={t("إغلاق المشغل", "Close player")}>
              <Text style={[styles.videoModalCloseText, { color: colors.mutedForeground }]}>×</Text>
            </Pressable>
          </View>
          <View style={[styles.videoStage, { backgroundColor: colors.tint }]}>
            {error ? (
              <View style={styles.videoState}>
                <Text style={[styles.videoStateTitle, { color: colors.primaryForeground, writingDirection: direction }]}>
                  {t("تعذر تشغيل التسجيل", "Unable to play this recording")}
                </Text>
                <Text style={[styles.videoStateBody, { color: colors.tint, writingDirection: direction }]}>
                  {error}
                </Text>
                <Pressable onPress={onRetry} style={styles.videoRetry}>
                  <Text style={[styles.videoRetryText, { color: colors.primaryForeground }]}>
                    {t("إعادة المحاولة", "Try again")}
                  </Text>
                </Pressable>
              </View>
            ) : url ? (
              <RecordingVideoStage url={url} onRetry={onRetry} />
            ) : (
              <View style={styles.videoLoading}>
                <ActivityIndicator color={colors.primaryForeground} />
                <Text style={[styles.videoLoadingText, { color: colors.primaryForeground, writingDirection: direction }]}>
                  {t("جارٍ تجهيز رابط التسجيل…", "Preparing the recording…")}
                </Text>
              </View>
            )}
          </View>
          <Pressable onPress={onClose} style={[styles.videoModalDone, { backgroundColor: colors.teal }]}>
            <Text style={[styles.videoModalDoneText, { color: colors.primaryForeground }]}>{t("إغلاق", "Close")}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function RecordingVideoStage({ url, onRetry }: { url: string; onRetry: () => void }) {
  if (Platform.OS === "web") {
    return <WebRecordingVideoStage url={url} onRetry={onRetry} />;
  }

  return <NativeRecordingVideoStage url={url} onRetry={onRetry} />;
}

function WebRecordingVideoStage({ url, onRetry }: { url: string; onRetry: () => void }) {
  const colors = useColors();
  const { t, direction } = useAppPreferences();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    setHasError(false);
    const handleError = () => setHasError(true);
    video.addEventListener("error", handleError);
    configureSessionRecordingWebVideo(video, url);

    return () => {
      video.removeEventListener("error", handleError);
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [url]);

  if (hasError) {
    return (
      <View style={styles.videoState}>
        <Text style={[styles.videoStateTitle, { color: colors.primaryForeground, writingDirection: direction }]}>
          {t("تعذر تشغيل التسجيل", "Unable to play this recording")}
        </Text>
        <Text style={[styles.videoStateBody, { color: colors.tint, writingDirection: direction }]}>
          {t("تعذر الوصول إلى الملف. أعد المحاولة لتجديد رابط التشغيل.", "The file could not be reached. Try again to refresh the playback link.")}
        </Text>
        <Pressable onPress={onRetry} style={styles.videoRetry}>
          <Text style={[styles.videoRetryText, { color: colors.primaryForeground }]}>
            {t("إعادة المحاولة", "Try again")}
          </Text>
        </Pressable>
      </View>
    );
  }

  return React.createElement("video", {
    ref: videoRef,
    controls: true,
    playsInline: true,
    preload: "none",
    style: {
      width: "100%",
      height: "100%",
      objectFit: "contain",
      backgroundColor: "#000",
    },
  });
}

function NativeRecordingVideoStage({ url, onRetry }: { url: string; onRetry: () => void }) {
  const colors = useColors();
  const { t, direction } = useAppPreferences();
  const [status, setStatus] = useState<"idle" | "loading" | "readyToPlay" | "error">("loading");
  const player = useVideoPlayer(url, (instance) => {
    instance.play();
  });

  useEffect(() => {
    setStatus("loading");
    const subscription = player.addListener("statusChange", ({ status: nextStatus }) => {
      setStatus(nextStatus);
    });
    return () => subscription.remove();
  }, [player]);

  if (status === "error") {
    return (
      <View style={styles.videoState}>
        <Text style={[styles.videoStateTitle, { color: colors.primaryForeground, writingDirection: direction }]}>
          {t("تعذر تشغيل التسجيل", "Unable to play this recording")}
        </Text>
        <Text style={[styles.videoStateBody, { color: colors.tint, writingDirection: direction }]}>
          {t("تعذر الوصول إلى الملف. أعد المحاولة لتجديد رابط التشغيل.", "The file could not be reached. Try again to refresh the playback link.")}
        </Text>
        <Pressable onPress={onRetry} style={styles.videoRetry}>
          <Text style={[styles.videoRetryText, { color: colors.primaryForeground }]}>
            {t("إعادة المحاولة", "Try again")}
          </Text>
        </Pressable>
      </View>
    );
  }

  return (
    <>
      <VideoView
        player={player}
        style={styles.videoView}
        contentFit="contain"
        nativeControls
        fullscreenOptions={{ enable: true }}
        allowsPictureInPicture
      />
      {status !== "readyToPlay" ? (
        <View style={styles.videoLoading}>
          <ActivityIndicator color={colors.primaryForeground} />
          <Text style={[styles.videoLoadingText, { color: colors.primaryForeground, writingDirection: direction }]}>
            {t("جارٍ تحميل التسجيل…", "Loading recording…")}
          </Text>
        </View>
      ) : null}
    </>
  );
}

function SessionReport({ value: raw }: { value: unknown }) {
  const colors = useColors();
  const { t, direction, formatNumber, locale } = useAppPreferences();
  const report = parseAiReport(raw);
  if (!report) {
    const fallback = typeof raw === "string" ? raw.trim() : "";
    return fallback ? <Text style={[styles.materialReportText, { color: colors.foreground, writingDirection: direction }]}>{fallback}</Text> : null;
  }

  const scoreItems = [
    { label: t("الأداء", "Performance"), value: reportNumber(report, "performance_score") },
    { label: t("الجودة", "Quality"), value: reportNumber(report, "quality_score") },
    { label: t("الفائدة", "Usefulness"), value: reportNumber(report, "usefulness_score") },
  ].filter((item): item is { label: string; value: number } => item.value !== null);
  const metricItems: Array<{ label: string; value: string }> = [];
  const addMetric = (key: string, label: string, unit?: string) => {
    const metric = reportNumber(report, key);
    if (metric !== null) metricItems.push({ label, value: `${formatNumber(metric)}${unit ? ` ${unit}` : ""}` });
  };
  addMetric("duration_minutes", t("مدة التحليل", "Analysis duration"), t("دقيقة", "min"));
  addMetric("teacher_speaking_minutes", t("تحدث المعلم", "Teacher speaking"), t("دقيقة", "min"));
  addMetric("student_speaking_minutes", t("تحدث الطالب", "Student speaking"), t("دقيقة", "min"));
  addMetric("total_messages", t("إجمالي الرسائل", "Total messages"));
  addMetric("total_silence_seconds", t("الصمت", "Silence"), t("ثانية", "sec"));
  const summary = typeof report.summary === "string" ? report.summary.trim() : "";
  const topics = reportStrings(report.extracted_topics);
  const questions = reportStrings(report.detected_questions);
  const warnings = reportStrings(report.gap_warnings);
  const generatedAt = typeof report.generated_at === "string" ? dateLabel(report.generated_at, locale) : null;
  const noRawResults = report.data_level === "no_raw_results";

  return (
    <View>
      {summary ? <Text style={[styles.reportSummary, { color: colors.foreground, writingDirection: direction }]}>{summary}</Text> : null}
      {noRawResults ? <View style={[styles.reportNotice, { backgroundColor: colors.goldSoft }]}><Icon name="info" size={14} color={colors.accentForeground} /><Text style={[styles.reportNoticeText, { color: colors.accentForeground, writingDirection: direction }]}>{t("لا توجد بيانات خام كافية لإجراء تحليل تفصيلي للجلسة.", "There was not enough raw data for a detailed session analysis.")}</Text></View> : null}
      {scoreItems.length ? <View style={styles.reportGrid}>{scoreItems.map((item) => <View key={item.label} style={[styles.reportScore, { backgroundColor: colors.background }]}><Text style={[styles.reportScoreValue, { color: colors.teal }]}>{`${formatNumber(item.value)}%`}</Text><Text style={[styles.reportScoreLabel, { color: colors.mutedForeground, writingDirection: direction }]}>{item.label}</Text></View>)}</View> : null}
      {metricItems.length ? <View style={styles.reportMetrics}>{metricItems.map((item) => <ValueRow key={item.label} label={item.label} value={item.value} />)}</View> : null}
      {topics.length ? <ReportList title={t("الموضوعات", "Topics")} items={topics} color={colors.teal} /> : null}
      {questions.length ? <ReportList title={t("الأسئلة المكتشفة", "Detected questions")} items={questions} color={colors.primary} /> : null}
      {warnings.length ? <ReportList title={t("نقاط تحتاج مراجعة", "Review points")} items={warnings} color={colors.destructive} /> : null}
      {generatedAt ? <Text style={[styles.reportGenerated, { color: colors.mutedForeground, writingDirection: direction }]}>{`${t("تم إنشاء التقرير", "Report generated")} · ${generatedAt}`}</Text> : null}
    </View>
  );
}

function ReportList({ title, items, color }: { title: string; items: string[]; color: string }) {
  const colors = useColors();
  const { direction } = useAppPreferences();
  return <View style={styles.reportList}><Text style={[styles.reportListTitle, { color: colors.foreground, writingDirection: direction }]}>{title}</Text>{items.map((item, index) => <View key={`${title}-${index}`} style={styles.reportListItem}><View style={[styles.reportBullet, { backgroundColor: color }]} /><Text style={[styles.reportListText, { color: colors.mutedForeground, writingDirection: direction }]}>{item}</Text></View>)}</View>;
}

function MaterialsScreen({ teacher }: { teacher: boolean }) {
  const colors = useColors();
  const { user } = useAuth();
  const { t: baseT, direction, locale } = useAppPreferences();
  const t = (arabic: string, english = "Check your connection and try again.") => baseT(arabic, english);
  const materialsRevision = useMaterialsRealtimeRefresh(user?.id, teacher);
  const query = useRemoteData(["session-materials", user?.id, teacher], async () => {
    if (!supabase || !user) return [];
    const column = teacher ? "teacher_id" : "student_id";
    const result = await supabase.from("session_materials").select("*").eq(column, user.id).eq("is_deleted", false).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false });
    if (result.error) throw result.error;
    const materials = (result.data ?? []) as Row[];
    if (!materials.length) return [];

    const sessionIds = materials
      .map((material) => text(material, "session_id"))
      .filter((value): value is string => Boolean(value));
    const studentIds = materials
      .map((material) => text(material, "student_id"))
      .filter((value): value is string => Boolean(value));
    const [{ data: sessions, error: sessionsError }, { data: profiles, error: profilesError }] = await Promise.all([
      sessionIds.length
        ? supabase.from("sessions").select("id, ai_report, booking_id, recording_url").in("id", sessionIds)
        : Promise.resolve({ data: [], error: null }),
      teacher && studentIds.length
        ? supabase.from("public_profiles").select("user_id, full_name").in("user_id", [...new Set(studentIds)])
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (sessionsError) throw sessionsError;
    if (profilesError) throw profilesError;

    const sessionRows = (sessions ?? []) as Row[];
    const sessionMap = new Map(sessionRows.map((session) => [text(session, "id") ?? "", session]));
    const profileMap = new Map(((profiles ?? []) as Row[]).map((profile) => [text(profile, "user_id") ?? "", text(profile, "full_name")]));
    const bookingIds = sessionRows
      .map((session) => text(session, "booking_id"))
      .filter((value): value is string => Boolean(value));
    const { data: bookings, error: bookingsError } = bookingIds.length
      ? await supabase.from("bookings").select("id, subjects(name)").in("id", [...new Set(bookingIds)])
      : { data: [], error: null };
    if (bookingsError) throw bookingsError;
    const subjectMap = new Map(
      ((bookings ?? []) as Row[]).map((booking) => {
        const subject = booking.subjects;
        const subjectName = subject && typeof subject === "object" && !Array.isArray(subject)
          ? (subject as Row).name
          : null;
        return [text(booking, "id") ?? "", typeof subjectName === "string" ? subjectName : null] as const;
      }),
    );

    return materials.map((material) => {
      const session = sessionMap.get(text(material, "session_id") ?? "");
      const bookingId = session ? text(session, "booking_id") : null;
      return {
        ...material,
        recording_url: resolveSessionMaterialRecordingUrl(
          value(material, "recording_url"),
          session ? value(session, "recording_url") : null,
        ),
        subject_name: subjectMap.get(bookingId ?? "") ?? null,
        ai_report: session ? value(session, "ai_report") : null,
        student_name: profileMap.get(text(material, "student_id") ?? "") ?? null,
        days_remaining: Math.max(0, Math.ceil((new Date(text(material, "expires_at") ?? "").getTime() - Date.now()) / (1000 * 60 * 60 * 24))),
      };
    }) as Row[];
  }, materialsRevision);
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null);
  const [recordingSourceUrl, setRecordingSourceUrl] = useState<string | null>(null);
  const [recordingTitle, setRecordingTitle] = useState("");
  const [recordingLoading, setRecordingLoading] = useState(false);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const openRecording = useCallback(async (url: string | null, title: string) => {
    setRecordingLoading(true);
    setRecordingError(null);
    setRecordingSourceUrl(url);
    setRecordingUrl(null);
    setRecordingTitle(title);
    try {
      setRecordingUrl(await resolveRecordingUrl(url));
    } catch {
      setRecordingError(null);
      Alert.alert(t("تعذر فتح التسجيل", "Unable to open recording"), t("تعذر تحميل التسجيل. تحقق من الاتصال وحاول مرة أخرى.", "Unable to load the recording. Check your connection and try again."));
    } finally {
      setRecordingLoading(false);
    }
  }, [t]);
  const closeRecording = useCallback(() => {
    setRecordingUrl(null);
    setRecordingSourceUrl(null);
    setRecordingError(null);
    setRecordingLoading(false);
  }, []);
  const retryRecording = useCallback(() => {
    if (recordingSourceUrl) void openRecording(recordingSourceUrl, recordingTitle);
  }, [openRecording, recordingSourceUrl, recordingTitle]);
  const materialTitle = (material: Row) => text(material, "title", "name") ?? text(material, "subject_name") ?? t("جلسة تعليمية", "Learning session");

  return (
    <Screen>
      <SectionHeader
        eyebrow={teacher ? t("مصادر طلابك التعليمية", "Your students’ learning resources") : t("مصادر التعلم الخاصة بك", "Your learning resources")}
        title={teacher ? t("مواد طلابي", "My students’ materials") : t("المواد التعليمية", "Learning materials")}
        avatarText={user?.email?.slice(0, 1)}
      />
      <View style={[styles.hero, { backgroundColor: colors.primary }]}>
        <View style={[styles.heroIcon, { backgroundColor: colors.tealSoft }]}>
          <Icon name="book-open" size={22} color={colors.teal} />
        </View>
        <View style={styles.heroCopy}>
          <Text style={[styles.heroEyebrow, { color: colors.tint, writingDirection: direction }]}>
            {t("جلساتك المرتبطة", "Your linked sessions")}
          </Text>
          <Text style={[styles.heroTitle, { color: colors.primaryForeground, writingDirection: direction }]}>
            {teacher ? t("مواد شاركتها مع الطلاب", "Materials shared with students") : t("ملفات ومراجعات جلساتك", "Your session files and reviews")}
          </Text>
          <Text style={[styles.heroBody, { color: colors.tint, writingDirection: direction }]}>
            {t("تسجيلات الجلسات المكتملة تبقى متاحة خلال مدة الإتاحة المحددة.", "Completed session recordings stay available during their configured access period.")}
          </Text>
        </View>
      </View>
      <SectionHeading title={t("المواد المتاحة", "Available materials")} />
      <StateBlock loading={query.loading} error={query.error} empty={!query.data?.length} onRetry={query.reload} />
      {query.data?.map((material) => (
        <View key={String(material.id)} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.cardTop}>
            <View style={[styles.iconBox, { backgroundColor: colors.tealSoft }]}>
              <Icon name="file-text" size={18} color={colors.teal} />
            </View>
            <View style={{ flex: 1, marginRight: 10, alignItems: "flex-end" }}>
              <Text style={[styles.cardTitle, { color: colors.foreground, width: "100%", writingDirection: direction }]}>
                {text(material, "title", "name") ?? text(material, "subject_name") ?? t("جلسة تعليمية", "Learning session")}
              </Text>
              <Text style={[styles.cardMeta, { color: colors.mutedForeground, writingDirection: direction }]}>
                {text(material, "subject_name") ?? text(material, "student_name") ?? t("جلسة مرتبطة بحسابك", "Session linked to your account")}
              </Text>
            </View>
          </View>
          <Text style={[styles.cardBody, { color: colors.mutedForeground, writingDirection: direction }]}>
            {text(material, "description") ?? t("تسجيل ومواد مرتبطة بجلسة تعليمية مكتملة.", "Recording and materials linked to a completed learning session.")}
          </Text>
          <ValueRow label={t("تاريخ الإضافة", "Added")} value={dateLabel(text(material, "created_at"), locale)} />
          {number(material, "duration_minutes", "duration") !== null ? (
            <ValueRow label={t("مدة التسجيل", "Recording duration")} value={`${number(material, "duration_minutes", "duration")} ${t("دقيقة", "min")}`} />
          ) : null}
          <ValueRow label={t("متبقي", "Remaining")} value={`${number(material, "days_remaining") ?? 0} ${t("يوم", "days")}`} />
          {value(material, "ai_report") !== null ? (
            <View style={[styles.materialReport, { backgroundColor: colors.navySoft, borderColor: colors.primary }]}>
              <Text style={[styles.materialReportLabel, { color: colors.primary }]}>{t("تقرير الجلسة", "Session report")}</Text>
              <SessionReport value={value(material, "ai_report")} />
            </View>
          ) : null}
          {text(material, "recording_url") ? (
            <Pressable
              onPress={() => void openRecording(text(material, "recording_url"), materialTitle(material))}
              style={({ pressed }) => [styles.actionButton, { backgroundColor: colors.tealSoft }, pressed && styles.pressed]}
            >
              <Text style={[styles.actionText, { color: colors.teal }]}>{t("فتح تسجيل الجلسة", "Open session recording")}</Text>
              <Icon name="play-circle" size={15} color={colors.teal} />
            </Pressable>
          ) : (
            <View style={[styles.pendingMaterial, { backgroundColor: colors.muted }]}>
              <Icon name="clock" size={15} color={colors.mutedForeground} />
              <Text style={[styles.pendingMaterialText, { color: colors.mutedForeground }]}>
                {t("جاري تجهيز تسجيل الجلسة", "Session recording is being prepared")}
              </Text>
            </View>
          )}
        </View>
      ))}
      <RecordingPlayerModal
        visible={recordingLoading || Boolean(recordingUrl) || Boolean(recordingError)}
        url={recordingUrl}
        title={recordingTitle}
        error={recordingError}
        onClose={closeRecording}
        onRetry={retryRecording}
      />
    </Screen>
  );
}

export function ConnectedSectionScreen({ section }: { section: ConnectedSection }) {
  if (section === "subscriptions") return <SubscriptionsScreen detail={false} />;
  if (section === "subscription") return <SubscriptionsScreen detail />;
  if (section === "invoices") return <InvoicesScreen />;
  if (section === "wallet") return <WalletScreen />;
  return <MaterialsScreen teacher={section === "teacher-materials"} />;
}

const styles = StyleSheet.create({
  state: { minHeight: 150, alignItems: "center", justifyContent: "center", gap: 10 },
  stateText: { fontSize: 11, fontFamily: "Inter_500Medium", writingDirection: "rtl" },
  hero: { minHeight: 158, borderRadius: 23, padding: 17, flexDirection: "row", alignItems: "center", marginBottom: 25 },
  heroIcon: { width: 58, height: 58, borderRadius: 19, alignItems: "center", justifyContent: "center", marginLeft: 4 },
  heroCopy: { flex: 1, alignItems: "flex-end", marginLeft: 14 },
  heroEyebrow: { width: "100%", fontSize: 10, fontFamily: "Inter_500Medium", textAlign: "right", writingDirection: "rtl" },
  heroTitle: { width: "100%", fontSize: 21, fontFamily: "Inter_700Bold", textAlign: "right", writingDirection: "rtl", marginTop: 6 },
  heroBody: { width: "100%", fontSize: 11, lineHeight: 18, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl", marginTop: 6 },
  card: { borderRadius: 18, borderWidth: 1, padding: 15, marginBottom: 11 },
  planCard: { borderRadius: 22, borderWidth: 1, padding: 14, marginBottom: 13, overflow: "hidden" },
  planCardTop: { minHeight: 67, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 13 },
  planPrice: { alignItems: "flex-start" },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  cardTitle: { fontSize: 14, fontFamily: "Inter_700Bold", textAlign: "right", writingDirection: "rtl" },
  cardMeta: { width: "100%", fontSize: 10, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl", marginTop: 3 },
  cardBody: { fontSize: 11, lineHeight: 18, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl", marginTop: 7 },
  featureList: { marginTop: 12, gap: 8 },
  featureRow: { flexDirection: "row-reverse", alignItems: "center", gap: 7 },
  featureText: { flex: 1, fontSize: 11, lineHeight: 17, fontFamily: "Inter_500Medium", textAlign: "right", writingDirection: "rtl" },
  price: { fontSize: 25, lineHeight: 31, fontFamily: "Inter_700Bold" },
  priceCurrency: { fontSize: 11, lineHeight: 16, fontFamily: "Inter_700Bold", marginTop: -1 },
  iconBox: { width: 42, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  valueRow: { minHeight: 34, borderBottomWidth: 1, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  label: { fontSize: 10, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl" },
  value: { fontSize: 11, fontFamily: "Inter_600SemiBold", textAlign: "right", writingDirection: "rtl" },
  actionButton: { minHeight: 46, borderRadius: 14, paddingHorizontal: 13, marginTop: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  actionText: { fontSize: 12, fontFamily: "Inter_700Bold", writingDirection: "rtl" },
  materialReport: { borderRadius: 14, borderWidth: 1, padding: 12, marginTop: 11 },
  materialReportLabel: { fontSize: 10, fontFamily: "Inter_700Bold", textAlign: "right", writingDirection: "rtl", marginBottom: 4 },
  materialReportText: { fontSize: 11, lineHeight: 18, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl" },
  reportSummary: { fontSize: 11, lineHeight: 19, fontFamily: "Inter_500Medium", textAlign: "right", writingDirection: "rtl" },
  reportNotice: { borderRadius: 10, padding: 9, marginTop: 9, flexDirection: "row", alignItems: "center", gap: 7 },
  reportNoticeText: { flex: 1, fontSize: 10, lineHeight: 17, fontFamily: "Inter_500Medium", textAlign: "right", writingDirection: "rtl" },
  reportGrid: { flexDirection: "row", gap: 7, marginTop: 11 },
  reportScore: { flex: 1, minHeight: 57, borderRadius: 10, padding: 7, alignItems: "center", justifyContent: "center" },
  reportScoreValue: { fontSize: 15, fontFamily: "Inter_700Bold" },
  reportScoreLabel: { fontSize: 9, fontFamily: "Inter_500Medium", textAlign: "center", writingDirection: "rtl", marginTop: 3 },
  reportMetrics: { marginTop: 8 },
  reportList: { marginTop: 10, gap: 5 },
  reportListTitle: { fontSize: 10, fontFamily: "Inter_700Bold", textAlign: "right", writingDirection: "rtl" },
  reportListItem: { flexDirection: "row-reverse", alignItems: "flex-start", gap: 6 },
  reportBullet: { width: 5, height: 5, borderRadius: 3, marginTop: 6 },
  reportListText: { flex: 1, fontSize: 10, lineHeight: 17, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl" },
  reportGenerated: { fontSize: 9, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl", marginTop: 10 },
  pendingMaterial: { minHeight: 42, borderRadius: 13, marginTop: 13, paddingHorizontal: 13, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  pendingMaterialText: { fontSize: 11, fontFamily: "Inter_600SemiBold", writingDirection: "rtl" },
  videoModalBackdrop: { flex: 1, justifyContent: "center", padding: 16 },
  videoModalCard: { width: "100%", borderRadius: 20, padding: 14 },
  videoModalHeader: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 12 },
  videoModalCopy: { flex: 1, alignItems: "flex-end" },
  videoModalTitle: { width: "100%", fontSize: 14, fontFamily: "Inter_700Bold", textAlign: "right", writingDirection: "rtl" },
  videoModalSubtitle: { width: "100%", fontSize: 10, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl", marginTop: 3 },
  videoModalClose: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  videoModalCloseText: { fontSize: 28, lineHeight: 30, fontFamily: "Inter_400Regular" },
  videoStage: { width: "100%", aspectRatio: 16 / 9, borderRadius: 14, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  videoView: { width: "100%", height: "100%" },
  videoLoading: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: 8 },
  videoLoadingText: { fontSize: 11, fontFamily: "Inter_500Medium", writingDirection: "rtl" },
  videoState: { paddingHorizontal: 20, alignItems: "center" },
  videoStateTitle: { fontSize: 13, fontFamily: "Inter_700Bold", textAlign: "center", writingDirection: "rtl" },
  videoStateBody: { fontSize: 10, lineHeight: 17, fontFamily: "Inter_400Regular", textAlign: "center", writingDirection: "rtl", marginTop: 8 },
  videoRetry: { minHeight: 36, paddingHorizontal: 15, borderRadius: 11, backgroundColor: "#1C9A7C", alignItems: "center", justifyContent: "center", marginTop: 12 },
  videoRetryText: { fontSize: 11, fontFamily: "Inter_700Bold", writingDirection: "rtl" },
  videoModalDone: { minHeight: 42, borderRadius: 12, marginTop: 12, alignItems: "center", justifyContent: "center" },
  videoModalDoneText: { fontSize: 11, fontFamily: "Inter_700Bold", writingDirection: "rtl" },
  badge: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: 9, fontSize: 10, fontFamily: "Inter_600SemiBold", overflow: "hidden" },
  balanceCard: { borderRadius: 20, borderWidth: 1, padding: 19, marginBottom: 17 },
  balanceLabel: { fontSize: 11, fontFamily: "Inter_500Medium", textAlign: "right", writingDirection: "rtl" },
  balance: { fontSize: 29, fontFamily: "Inter_700Bold", textAlign: "right", marginTop: 8 },
  usageCard: { borderRadius: 18, borderWidth: 1, padding: 15, marginBottom: 17 },
  usageStats: { flexDirection: "row", gap: 8, marginTop: 14 },
  usageStat: { flex: 1, minHeight: 72, borderRadius: 13, padding: 9, alignItems: "center", justifyContent: "center" },
  usageNumber: { fontSize: 15, fontFamily: "Inter_700Bold", textAlign: "center" },
  usageLabel: { fontSize: 9, fontFamily: "Inter_400Regular", textAlign: "center", writingDirection: "rtl", marginTop: 4 },
  progressTrack: { height: 7, borderRadius: 5, overflow: "hidden", marginTop: 15 },
  progressFill: { height: "100%", borderRadius: 5 },
  usageCaption: { flexDirection: "row", justifyContent: "space-between", gap: 8, marginTop: 7 },
  consumptionTitle: { flex: 1, alignItems: "flex-end", marginHorizontal: 10 },
  deductionAmount: { fontSize: 15, fontFamily: "Inter_700Bold" },
  invoiceActions: { flexDirection: "row", gap: 8, marginTop: 13 },
  invoiceAction: { minHeight: 40, flex: 1, borderRadius: 12, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  invoiceActionText: { fontSize: 10, fontFamily: "Inter_700Bold", writingDirection: "rtl" },
  promoCard: { borderRadius: 18, borderWidth: 1, padding: 15, marginBottom: 13 },
  promoLabel: { fontSize: 12, fontFamily: "Inter_700Bold", textAlign: "right", writingDirection: "rtl" },
  promoInput: { minHeight: 42, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, marginTop: 9, textAlign: "right", writingDirection: "rtl", fontSize: 12, fontFamily: "Inter_500Medium" },
  subscriptionSections: { gap: 10, marginBottom: 14 },
  subscriptionSection: { gap: 8 },
  subscriptionHeader: { minHeight: 45, borderRadius: 13, borderWidth: 1, paddingHorizontal: 12, flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between" },
  subscriptionHeaderText: { flex: 1, fontSize: 12, fontFamily: "Inter_700Bold", textAlign: "right", writingDirection: "rtl" },
  pressed: { opacity: 0.72 },
});