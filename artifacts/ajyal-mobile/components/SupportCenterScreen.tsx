import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { EmptyState, goBackOrHome, Icon, Screen } from "@/components/AjyalUI";
import { useColors } from "@/hooks/useColors";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import { setActiveSupportTicketId } from "@/lib/activeChatNotifications";

type Row = Record<string, unknown>;
type SupportTab = "support" | "messages" | "ai";
type AiMessage = { role: "user" | "assistant"; content: string };

const QUICK_REPLIES = [
  { ar: "متى موعد حصتي القادمة؟", en: "When is my next lesson?" },
  { ar: "كم الدقائق المتبقية في باقتي؟", en: "How many minutes are left in my plan?" },
  { ar: "ما هي واجباتي الحالية؟", en: "What assignments do I have?" },
  { ar: "أريد التحدث مع الدعم البشري", en: "I would like to contact human support" },
];

function text(row: Row, ...keys: string[]): string {
  for (const key of keys) {
    if (typeof row[key] === "string" && row[key]) return row[key] as string;
  }
  return "";
}

function dateLabel(row: Row): string {
  const raw = text(row, "created_at", "updated_at");
  if (!raw) return "—";
  const date = new Date(raw);
  return Number.isNaN(date.getTime())
    ? raw
    : new Intl.DateTimeFormat("ar-SA", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(date);
}

function errorMessage(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "message" in error) {
    const message = String((error as { message?: unknown }).message || "");
    if (message) return message;
  }
  return fallback;
}

export default function SupportCenterScreen({ mode = "support" }: { mode?: "support" | "help" } = {}) {
  const supportMessagesRef = useRef<ScrollView>(null);
  const aiMessagesRef = useRef<ScrollView>(null);
  const colors = useColors();
  const { user } = useAuth();
  const { t, direction } = useAppPreferences();
  const isRTL = direction === "rtl";
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<SupportTab>(mode === "help" ? "ai" : "support");
  const [tickets, setTickets] = useState<Row[]>([]);
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Row[]>([]);
  const [ticketSubject, setTicketSubject] = useState("");
  const [draft, setDraft] = useState("");
  const [showNewTicket, setShowNewTicket] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [aiMessages, setAiMessages] = useState<AiMessage[]>([]);
  const [aiDraft, setAiDraft] = useState("");
  const [aiSending, setAiSending] = useState(false);
  const [aiTicketId, setAiTicketId] = useState<string | null>(null);
  const realtimeSequence = useRef(0);

  const currentTicket = useMemo(
    () => tickets.find((ticket) => String(ticket.id) === ticketId),
    [ticketId, tickets],
  );
  const activeSupportTicketId = tab === "support" && !showNewTicket ? ticketId : null;

  useFocusEffect(useCallback(() => {
    setActiveSupportTicketId(activeSupportTicketId);
    return () => setActiveSupportTicketId(null);
  }, [activeSupportTicketId]));

  const loadTickets = async (preferredId?: string | null) => {
    if (!supabase || !user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    const result = await supabase
      .from("support_tickets")
      .select("*")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false });
    if (result.error) {
      setError(errorMessage(result.error, t("تعذر تحميل تذاكر الدعم.", "Unable to load support tickets.")));
      setLoading(false);
      return;
    }
    const rows = (result.data ?? []) as Row[];
    setTickets(rows);
    setTicketId((current) => {
      const wanted = preferredId ?? current;
      return wanted && rows.some((row) => String(row.id) === wanted)
        ? wanted
        : rows[0]
          ? String(rows[0].id)
          : null;
    });
    setLoading(false);
  };

  const loadMessages = async (id: string) => {
    if (!supabase) return;
    const result = await supabase.from("support_messages").select("*").eq("ticket_id", id).order("created_at", { ascending: true });
    if (result.error) {
      setError(errorMessage(result.error, t("تعذر تحميل رسائل التذكرة.", "Unable to load ticket messages.")));
      return;
    }
    setMessages((result.data ?? []) as Row[]);
  };

  useEffect(() => {
    if (mode === "help") {
      setLoading(false);
      return;
    }
    void loadTickets();
  }, [user?.id, mode]);

  useEffect(() => {
    if (mode !== "support" || !supabase || !user?.id) return;
    let active = true;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const refreshTickets = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        void supabase
          ?.from("support_tickets")
          .select("*")
          .eq("user_id", user.id)
          .order("updated_at", { ascending: false })
          .then((result) => {
            if (!active) return;
            if (result.error) {
              console.warn("[support] Could not refresh ticket list:", result.error.message);
              return;
            }
            const rows = (result.data ?? []) as Row[];
            setTickets(rows);
            setTicketId((current) => current && rows.some((row) => String(row.id) === current)
              ? current
              : rows[0] ? String(rows[0].id) : null);
          });
      }, 150);
    };
    const channel = supabase
      .channel(`support-ticket-list-${user.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "support_tickets", filter: `user_id=eq.${user.id}` }, refreshTickets)
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.warn(`[support] Ticket list Realtime ${status.toLowerCase()}; refresh-on-focus remains available.`);
        }
      });
    const fallbackInterval = setInterval(refreshTickets, 60_000);
    return () => {
      active = false;
      if (refreshTimer) clearTimeout(refreshTimer);
      clearInterval(fallbackInterval);
      void supabase?.removeChannel(channel);
    };
  }, [mode, user?.id]);

  useEffect(() => {
    if (!ticketId || !supabase) {
      setMessages([]);
      return;
    }
    void loadMessages(ticketId);
    let channel: ReturnType<NonNullable<typeof supabase>["channel"]> | null = null;
    try {
      // React Strict Mode can mount this effect twice before the previous
      // channel has finished leaving. A unique topic prevents Supabase from
      // reusing a subscribed channel and throwing synchronously.
      const topic = `mobile-support-${ticketId}-${realtimeSequence.current++}`;
      channel = supabase.channel(topic);
      channel.on("postgres_changes", { event: "INSERT", schema: "public", table: "support_messages", filter: `ticket_id=eq.${ticketId}` }, (payload) => {
        const incoming = payload.new as Row;
        setMessages((current) => current.some((item) => String(item.id) === String(incoming.id)) ? current : [...current, incoming]);
      });
      void channel.subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          // Realtime is an enhancement; the initial query and explicit sends
          // remain usable when the project has not enabled this table yet.
          console.warn(`[support] Realtime unavailable: ${status}`);
        }
      });
    } catch (caught) {
      console.warn("[support] Realtime subscription skipped", caught);
    }
    return () => {
      if (channel) void supabase?.removeChannel(channel);
    };
  }, [ticketId]);

  const createTicket = async (subject = ticketSubject) => {
    if (!supabase || !user || !subject.trim() || sending) return null;
    setSending(true);
    setError("");
    const result = await supabase.from("support_tickets").insert({ user_id: user.id, subject: subject.trim() }).select().single();
    if (result.error || !result.data) {
      const message = errorMessage(result.error, t("تعذر إنشاء طلب الدعم.", "Unable to create the support request."));
      setError(message);
      Alert.alert(t("تعذر إنشاء الطلب", "Unable to create request"), message);
      setSending(false);
      return null;
    }
    const id = String(result.data.id);
    setTickets((current) => [result.data as Row, ...current]);
    setTicketId(id);
    setTicketSubject("");
    setShowNewTicket(false);
    setTab(mode === "help" ? "ai" : "support");
    setMessages([]);
    setSending(false);
    return id;
  };

  const sendSupportMessage = async () => {
    if (!supabase || !user || !ticketId || !draft.trim() || sending) return;
    setSending(true);
    const content = draft.trim();
    const result = await supabase.from("support_messages").insert({
      ticket_id: ticketId,
      sender_id: user.id,
      content,
      is_admin: false,
    }).select().single();
    if (result.error) {
      const message = errorMessage(result.error, t("تعذر إرسال الرد.", "Unable to send the reply."));
      setError(message);
      Alert.alert(t("تعذر الإرسال", "Unable to send"), message);
    } else {
      setMessages((current) => current.some((item) => String(item.id) === String(result.data?.id)) ? current : [...current, result.data as Row]);
      setDraft("");
    }
    setSending(false);
  };

  const sendAiMessage = async (preset?: string) => {
    if (!supabase || !user || aiSending) return;
    const content = (preset ?? aiDraft).trim();
    if (!content) return;
    const history = [...aiMessages, { role: "user" as const, content }];
    setAiMessages(history);
    setAiDraft("");
    setAiSending(true);
    try {
      const result = await supabase.functions.invoke("ai-support", { body: { messages: history } });
      if (result.error) throw result.error;
      const reply = typeof result.data?.content === "string"
        ? result.data.content
        : t("سأراجع طلبك وأساعدك بما أستطيع. إذا احتجت فريق الدعم البشري سأحوّلك إليه.", "I’ll review your request and help as much as I can. I can hand you to human support if needed.");
      const ticket = result.data?.ticket as { id?: string } | null;
      if (ticket?.id) setAiTicketId(ticket.id);
      setAiMessages((current) => [...current, { role: "assistant", content: reply }]);
    } catch (caught) {
      setAiMessages((current) => [...current, { role: "assistant", content: errorMessage(caught, t("حدث خطأ في الاتصال بالمساعد. حاول مرة أخرى.", "The assistant could not connect. Try again.")) }]);
    } finally {
      setAiSending(false);
    }
  };

  const handoffToSupport = async () => {
    if (aiTicketId) {
      setTicketId(aiTicketId);
      await loadTickets(aiTicketId);
      setTab("support");
      return;
    }
    const firstQuestion = aiMessages.find((message) => message.role === "user")?.content ?? t("استفسار من المساعد الذكي", "Question from AI assistant");
    const id = await createTicket(`محادثة المساعد: ${firstQuestion.slice(0, 55)}`);
    if (!id || !supabase || !user) return;
    const conversation = aiMessages.map((message) => `${message.role === "user" ? "المستخدم" : "المساعد"}: ${message.content}`).join("\n\n");
    await supabase.from("support_messages").insert({ ticket_id: id, sender_id: user.id, content: `سجل المحادثة مع المساعد الذكي:\n\n${conversation}`, is_admin: false });
    await loadMessages(id);
  };

  const tabs: Array<{ id: SupportTab; label: string; icon: "headphones" | "message-square" | "star" }> = mode === "help"
    ? [
        { id: "ai", label: t("المساعد الذكي", "AI assistant"), icon: "star" },
        { id: "messages", label: t("الرسائل", "Messages"), icon: "message-square" },
      ]
    : [{ id: "support", label: t("الدعم الفني", "Technical support"), icon: "headphones" }];

  return (
    <Screen
      scroll={false}
      contentStyle={[
        styles.screenContent,
        {
          width: "100%",
          maxWidth: windowWidth >= 768 ? 1160 : undefined,
          alignSelf: "center",
          paddingHorizontal: windowWidth >= 768 ? 24 : 12,
          paddingBottom: Math.max(insets.bottom + 12, 16),
        },
      ]}
    >
      <KeyboardAvoidingView style={styles.flex} behavior="padding" keyboardVerticalOffset={0}>
        <LinearGradient
          colors={[colors.teal, colors.primary]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[styles.centerHeader, { flexDirection: isRTL ? "row" : "row-reverse" }]}
        >
          <Pressable onPress={() => goBackOrHome()} hitSlop={8} style={styles.headerIcon}><Icon name="x" size={17} color={colors.primaryForeground} /></Pressable>
          <View style={[styles.centerHeaderCopy, { alignItems: isRTL ? "flex-end" : "flex-start" }]}>
            <Text style={[styles.centerHeaderEyebrow, { color: colors.tint, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{mode === "help" ? t("تعلم وتواصل بسهولة", "Learn and connect easily") : t("نحن هنا لمساعدتك", "We are here to help")}</Text>
            <Text style={[styles.centerHeaderTitle, { color: colors.primaryForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{mode === "help" ? t("مركز المساعدة", "Help center") : t("تواصل مع الفريق", "Contact the team")}</Text>
            <Text style={[styles.centerHeaderBody, { color: colors.tint, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{mode === "help" ? t("المساعد والرسائل في مكان واحد", "Your assistant and messages in one place") : t("الدعم الفني والتذاكر في مكان واحد", "Technical support and tickets in one place")}</Text>
          </View>
          <View style={[styles.headerBubble, { backgroundColor: colors.navySoft }]}>
            <Icon name={mode === "help" ? "star" : "headphones"} size={21} color={colors.primaryForeground} />
            <View style={[styles.onlineDot, { backgroundColor: colors.teal, [isRTL ? "left" : "right"]: 0 }]} />
          </View>
        </LinearGradient>

        <View style={[styles.tabs, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: isRTL ? "row-reverse" : "row" }]}>
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <Pressable key={item.id} testID={`support-tab-${item.id}`} onPress={() => setTab(item.id)} style={[styles.tab, { borderColor: active ? colors.primary : "transparent", flexDirection: isRTL ? "row-reverse" : "row" }, active && { backgroundColor: colors.navySoft }]}>
                <Icon name={item.icon} size={14} color={active ? colors.primary : colors.mutedForeground} />
                <Text style={[styles.tabText, { color: active ? colors.primary : colors.mutedForeground, writingDirection: direction }]}>{item.label}</Text>
              </Pressable>
            );
          })}
        </View>

        {tab === "support" ? (
          <View style={styles.flex}>
              <View style={[styles.sectionBar, { borderBottomColor: colors.border, flexDirection: isRTL ? "row-reverse" : "row" }]}>
              <View style={[styles.sectionBarCopy, { alignItems: isRTL ? "flex-end" : "flex-start" }]}>
                <Text style={[styles.sectionTitle, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{ticketId ? text(currentTicket ?? {}, "subject") || t("طلب الدعم", "Support request") : t("الدعم الفني", "Technical support")}</Text>
                <Text style={[styles.sectionSubtitle, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{ticketId ? t("محادثة مع فريق الدعم", "Conversation with support") : t("لديك طلبات وتواصل مع فريق الدعم", "Your requests and contact with support")}</Text>
              </View>
              <Pressable testID="new-support-ticket" onPress={() => setShowNewTicket((current) => !current)} style={[styles.newTicketButton, { backgroundColor: colors.primary, flexDirection: isRTL ? "row-reverse" : "row" }]}>
                <Icon name="plus" size={14} color={colors.primaryForeground} />
                <Text style={[styles.newTicketText, { color: colors.primaryForeground, writingDirection: direction }]}>{t("تذكرة جديدة", "New ticket")}</Text>
              </Pressable>
            </View>
            {showNewTicket ? (
              <View style={[styles.newTicketCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={[styles.newTicketIntro, { backgroundColor: colors.tealSoft, flexDirection: isRTL ? "row-reverse" : "row" }]}>
                  <View style={[styles.newTicketIntroIcon, { backgroundColor: colors.teal }]}><Icon name="edit-3" size={15} color={colors.primaryForeground} /></View>
                  <View style={[styles.newTicketIntroCopy, { alignItems: isRTL ? "flex-end" : "flex-start" }]}>
                    <Text style={[styles.newTicketIntroTitle, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{t("كيف نساعدك اليوم؟", "How can we help today?")}</Text>
                    <Text style={[styles.newTicketIntroBody, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{t("اكتب عنواناً مختصراً وسيتابع فريقنا طلبك.", "Add a short subject and our team will follow up.")}</Text>
                  </View>
                </View>
                <TextInput value={ticketSubject} onChangeText={setTicketSubject} placeholder={t("اكتب عنوان المشكلة أو الاستفسار", "Describe the issue or question")} placeholderTextColor={colors.mutedForeground} textAlign={isRTL ? "right" : "left"} style={[styles.subjectInput, { color: colors.foreground, borderColor: colors.border, writingDirection: direction }]} />
                <Pressable disabled={!ticketSubject.trim() || sending} onPress={() => void createTicket()} style={[styles.fullButton, { backgroundColor: ticketSubject.trim() ? colors.primary : colors.muted, flexDirection: isRTL ? "row-reverse" : "row" }]}>
                  {sending ? <ActivityIndicator color={colors.primaryForeground} /> : <><Icon name="send" size={14} color={ticketSubject.trim() ? colors.primaryForeground : colors.mutedForeground} /><Text style={[styles.fullButtonText, { color: ticketSubject.trim() ? colors.primaryForeground : colors.mutedForeground, writingDirection: direction }]}>{t("إرسال الطلب", "Submit request")}</Text></>}
                </Pressable>
              </View>
            ) : null}
            {loading ? <View style={styles.center}><ActivityIndicator color={colors.teal} /></View> : error ? <EmptyState icon="alert-circle" title={t("تعذر تحميل الدعم", "Unable to load support")} body={error} action={t("إعادة المحاولة", "Try again")} onAction={() => void loadTickets()} /> : ticketId ? (
              <View style={styles.flex}>
                <ScrollView ref={supportMessagesRef} onContentSizeChange={() => supportMessagesRef.current?.scrollToEnd({ animated: false })} style={[styles.messages, styles.wideContent]} contentContainerStyle={styles.messagesContent} showsVerticalScrollIndicator={false} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled">
                  {messages.length ? messages.map((message) => {
                    const mine = message.is_admin !== true;
                    return <View key={String(message.id)} style={[styles.messageBubble, { alignSelf: mine ? "flex-end" : "flex-start", backgroundColor: mine ? colors.primary : colors.card, borderColor: colors.border }]}><Text style={[styles.messageText, { color: mine ? colors.primaryForeground : colors.foreground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{text(message, "content")}</Text><Text style={[styles.messageDate, { color: mine ? colors.tint : colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{dateLabel(message)}</Text></View>;
                  }) : <EmptyState icon="headphones" title={t("ابدأ التواصل مع الدعم", "Start a support conversation")} body={t("اكتب رسالتك وسيتمكن فريق الدعم من متابعتها.", "Write a message and the support team will follow up.")} />}
                </ScrollView>
                <View style={[styles.composerDock, { backgroundColor: colors.card, borderColor: colors.border, paddingBottom: Math.max(insets.bottom, 8) }]}>
                  <View style={[styles.composer, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: isRTL ? "row" : "row-reverse" }]}>
                    <Pressable disabled={sending || !draft.trim()} onPress={() => void sendSupportMessage()} style={[styles.sendButton, { backgroundColor: draft.trim() ? colors.primary : colors.muted }]}><Icon name="send" size={16} color={draft.trim() ? colors.primaryForeground : colors.mutedForeground} /></Pressable>
                    <TextInput value={draft} onChangeText={setDraft} placeholder={t("اكتب رسالتك لفريق الدعم…", "Write to support…")} placeholderTextColor={colors.mutedForeground} multiline textAlign={isRTL ? "right" : "left"} style={[styles.composerInput, { color: colors.foreground, writingDirection: direction }]} />
                  </View>
                </View>
              </View>
            ) : tickets.length ? (
               <ScrollView style={[styles.messages, styles.wideContent]} contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false}>
                 {tickets.map((ticket) => <Pressable key={String(ticket.id)} onPress={() => setTicketId(String(ticket.id))} style={[styles.ticketCard, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: isRTL ? "row-reverse" : "row" }]}><View style={[styles.ticketIcon, { backgroundColor: colors.tealSoft }]}><Icon name="headphones" size={18} color={colors.teal} /></View><View style={[styles.ticketCopy, { alignItems: isRTL ? "flex-end" : "flex-start" }]}><Text style={[styles.ticketTitle, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{text(ticket, "subject") || t("طلب دعم", "Support request")}</Text><Text style={[styles.ticketMeta, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{dateLabel(ticket)} · {text(ticket, "status") || t("مفتوحة", "Open")}</Text></View><Icon name={isRTL ? "chevron-left" : "chevron-right"} size={16} color={colors.mutedForeground} /></Pressable>)}
              </ScrollView>
            ) : (
              <View style={styles.emptyWrap}><View style={[styles.emptySupportIcon, { backgroundColor: colors.navySoft }]}><Icon name="headphones" size={27} color={colors.primary} /></View><Text style={[styles.emptyTitle, { color: colors.foreground, writingDirection: direction }]}>{t("لا توجد تذاكر", "No tickets yet")}</Text><Text style={[styles.emptyBody, { color: colors.mutedForeground, writingDirection: direction }]}>{t("أنشئ تذكرة جديدة وسيساعدك فريق الدعم داخل هذه النافذة.", "Create a ticket and the support team will help you here.")}</Text></View>
            )}
          </View>
        ) : tab === "messages" ? (
          <View style={styles.messagesLanding}>
            <View style={[styles.emptySupportIcon, { backgroundColor: colors.navySoft }]}><Icon name="message-square" size={27} color={colors.primary} /></View>
            <Text style={[styles.emptyTitle, { color: colors.foreground, writingDirection: direction }]}>{t("رسائلك التعليمية", "Your learning messages")}</Text>
            <Text style={[styles.emptyBody, { color: colors.mutedForeground, writingDirection: direction }]}>{t("افتح المحادثات المرتبطة بحجوزاتك وتواصل مع معلميك.", "Open booking conversations and contact your teachers.")}</Text>
            <Pressable onPress={() => router.push("/(tabs)/messages")} style={[styles.fullButton, { backgroundColor: colors.primary, flexDirection: isRTL ? "row-reverse" : "row" }]}><Text style={[styles.fullButtonText, { color: colors.primaryForeground, writingDirection: direction }]}>{t("فتح المحادثات", "Open messages")}</Text><Icon name={isRTL ? "arrow-left" : "arrow-right"} size={15} color={colors.primaryForeground} /></Pressable>
          </View>
        ) : (
          <View style={styles.flex}>
             <ScrollView ref={aiMessagesRef} onContentSizeChange={() => aiMessagesRef.current?.scrollToEnd({ animated: false })} style={[styles.aiMessages, styles.wideContent]} contentContainerStyle={styles.aiContent} showsVerticalScrollIndicator={false} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled">
               <View style={[styles.aiHeader, { flexDirection: isRTL ? "row-reverse" : "row" }]}>
                <View style={[styles.aiAvatar, { backgroundColor: colors.navySoft }]}><Icon name="star" size={24} color={colors.primary} /><View style={[styles.aiOnline, { backgroundColor: colors.teal }]} /></View>
                 <View style={[styles.aiHeaderCopy, { alignItems: isRTL ? "flex-end" : "flex-start" }]}><Text style={[styles.aiTitle, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{t("المساعد الذكي", "AI assistant")}</Text><Text style={[styles.aiSubtitle, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{t("متصل دائماً · يفهم بياناتك", "Always available · understands your account")}</Text></View>
              </View>
             {!aiMessages.length ? <View style={styles.aiWelcome}><View style={[styles.aiWelcomeIcon, { backgroundColor: colors.navySoft }]}><Icon name="star" size={27} color={colors.primary} /></View><Text style={[styles.aiWelcomeTitle, { color: colors.foreground, writingDirection: direction }]}>{t("مرحباً 👋", "Hello 👋")}</Text><Text style={[styles.aiWelcomeBody, { color: colors.mutedForeground, writingDirection: direction }]}>{t("أنا مساعدك الذكي. اسألني عن باقتك أو حصصك أو واجباتك، ويمكنني تحويلك لفريق الدعم البشري.", "I’m your AI assistant. Ask about your plan, sessions, or assignments, and I can hand you to human support.")}</Text></View> : null}
               {aiMessages.map((message, index) => <View key={`${message.role}-${index}`} style={[styles.aiBubble, { alignSelf: message.role === "user" ? "flex-end" : "flex-start", backgroundColor: message.role === "user" ? colors.primary : colors.card, borderColor: colors.border }]}><Text style={[styles.aiBubbleText, { color: message.role === "user" ? colors.primaryForeground : colors.foreground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{message.content}</Text></View>)}
              {mode !== "help" && aiTicketId ? <Pressable onPress={() => void handoffToSupport()} style={[styles.handoffButton, { backgroundColor: colors.tealSoft, flexDirection: isRTL ? "row-reverse" : "row" }]}><Icon name="headphones" size={15} color={colors.teal} /><Text style={[styles.handoffText, { color: colors.teal, writingDirection: direction }]}>{t("فتح تذكرة الدعم", "Open support ticket")}</Text></Pressable> : null}
            </ScrollView>
              {!aiMessages.length ? <View style={[styles.quickReplies, { borderTopColor: colors.border }]}><Text style={[styles.quickLabel, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{t("اقتراحات سريعة:", "Quick suggestions:")}</Text><View style={[styles.quickWrap, { flexDirection: isRTL ? "row-reverse" : "row" }]}>{QUICK_REPLIES.map((reply) => {
                const label = t(reply.ar, reply.en);
                return <Pressable key={reply.ar} onPress={() => void sendAiMessage(label)} style={[styles.quickChip, { backgroundColor: colors.muted }]}><Text style={[styles.quickText, { color: colors.primary, writingDirection: direction }]}>{label}</Text></Pressable>;
              })}</View></View> : null}
             <View style={[styles.composerDock, { backgroundColor: colors.card, borderColor: colors.border, paddingBottom: Math.max(insets.bottom, 8) }]}>
                <View style={[styles.composer, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: isRTL ? "row" : "row-reverse" }]}>
                 <Pressable testID="ai-send-button" disabled={aiSending || !aiDraft.trim()} onPress={() => void sendAiMessage()} style={[styles.sendButton, { backgroundColor: aiDraft.trim() ? colors.primary : colors.muted }]}>{aiSending ? <ActivityIndicator size="small" color={colors.primaryForeground} /> : <Icon name="send" size={16} color={aiDraft.trim() ? colors.primaryForeground : colors.mutedForeground} />}</Pressable>
                  <TextInput testID="ai-message-input" value={aiDraft} onChangeText={setAiDraft} placeholder={aiSending ? t("جاري التفكير…", "Thinking…") : t("اسأل المساعد الذكي…", "Ask the AI assistant…")} placeholderTextColor={colors.mutedForeground} multiline textAlign={isRTL ? "right" : "left"} style={[styles.composerInput, { color: colors.foreground, writingDirection: direction }]} />
               </View>
             </View>
          </View>
        )}
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screenContent: { paddingHorizontal: 12 },
  wideContent: { width: "100%", alignSelf: "center", maxWidth: 1120 },
  centerHeader: { minHeight: 82, borderTopLeftRadius: 23, borderTopRightRadius: 23, paddingHorizontal: 13, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 10, shadowColor: "#173E8C", shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 3 },
  headerIcon: { width: 25, height: 25, alignItems: "center", justifyContent: "center" },
  centerHeaderCopy: { flex: 1, alignItems: "flex-end" },
  centerHeaderEyebrow: { width: "100%", fontSize: 8, fontFamily: "Inter_600SemiBold", textAlign: "right", writingDirection: "rtl", marginBottom: 2 },
  centerHeaderTitle: { width: "100%", fontSize: 14, fontFamily: "Inter_700Bold", textAlign: "right", writingDirection: "rtl" },
  centerHeaderBody: { width: "100%", fontSize: 9, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl", marginTop: 2 },
  headerBubble: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", position: "relative", borderWidth: 2, borderColor: "rgba(255,255,255,0.28)" },
  onlineDot: { width: 10, height: 10, borderRadius: 5, position: "absolute", bottom: -1, left: 0, borderWidth: 2, borderColor: "#fff" },
  tabs: { minHeight: 51, borderBottomWidth: 1, flexDirection: "row-reverse", alignItems: "center", padding: 5, gap: 4 },
  tab: { flex: 1, minHeight: 40, borderRadius: 13, borderWidth: 1, flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 5 },
  tabText: { fontSize: 9, fontFamily: "Inter_600SemiBold", writingDirection: "rtl" },
  sectionBar: { minHeight: 67, paddingHorizontal: 13, flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", gap: 10, borderBottomWidth: 1 },
  sectionBarCopy: { flex: 1, alignItems: "flex-end" },
  sectionTitle: { width: "100%", fontSize: 15, fontFamily: "Inter_700Bold", textAlign: "right", writingDirection: "rtl" },
  sectionSubtitle: { width: "100%", fontSize: 9, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl", marginTop: 2 },
  newTicketButton: { minHeight: 36, borderRadius: 18, paddingHorizontal: 12, flexDirection: "row-reverse", alignItems: "center", gap: 5, shadowColor: "#173E8C", shadowOpacity: 0.16, shadowRadius: 7, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  newTicketText: { fontSize: 10, fontFamily: "Inter_700Bold", writingDirection: "rtl" },
  newTicketCard: { borderWidth: 1, borderRadius: 19, padding: 11, margin: 10, shadowColor: "#173E8C", shadowOpacity: 0.06, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 1 },
  newTicketIntro: { minHeight: 51, borderRadius: 14, padding: 8, flexDirection: "row-reverse", alignItems: "center", gap: 8, marginBottom: 9 },
  newTicketIntroIcon: { width: 32, height: 32, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  newTicketIntroCopy: { flex: 1, alignItems: "flex-end" },
  newTicketIntroTitle: { width: "100%", fontSize: 11, fontFamily: "Inter_700Bold", textAlign: "right", writingDirection: "rtl" },
  newTicketIntroBody: { width: "100%", fontSize: 8, lineHeight: 13, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl", marginTop: 2 },
  subjectInput: { minHeight: 46, borderWidth: 1, borderRadius: 13, paddingHorizontal: 11, fontSize: 11, fontFamily: "Inter_400Regular", writingDirection: "rtl", backgroundColor: "transparent" },
  fullButton: { minHeight: 42, borderRadius: 13, paddingHorizontal: 14, flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 7, marginTop: 9 },
  fullButtonText: { fontSize: 11, fontFamily: "Inter_700Bold", writingDirection: "rtl" },
  messages: { flex: 1 },
  messagesContent: { padding: 12, flexGrow: 1, justifyContent: "flex-end", gap: 8 },
  listContent: { padding: 12, gap: 9 },
  ticketCard: { minHeight: 68, borderWidth: 1, borderRadius: 16, padding: 11, flexDirection: "row-reverse", alignItems: "center", gap: 9 },
  ticketIcon: { width: 39, height: 39, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  ticketCopy: { flex: 1, alignItems: "flex-end" },
  ticketTitle: { width: "100%", fontSize: 12, fontFamily: "Inter_700Bold", textAlign: "right", writingDirection: "rtl" },
  ticketMeta: { width: "100%", fontSize: 9, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl", marginTop: 3 },
  messageBubble: { maxWidth: "84%", borderWidth: 1, borderRadius: 16, padding: 11 },
  messageText: { fontSize: 11, lineHeight: 18, fontFamily: "Inter_500Medium", textAlign: "right", writingDirection: "rtl" },
  messageDate: { fontSize: 8, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl", marginTop: 5 },
  composerDock: { borderTopWidth: 1, paddingTop: 8, paddingHorizontal: 9 },
  composer: { minHeight: 56, borderWidth: 1, borderRadius: 17, padding: 7, flexDirection: "row", alignItems: "flex-end", gap: 7 },
  composerInput: { flex: 1, minHeight: 38, maxHeight: 86, paddingHorizontal: 9, paddingVertical: 8, fontSize: 11, fontFamily: "Inter_400Regular", writingDirection: "rtl" },
  sendButton: { width: 39, height: 39, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 9 },
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  emptySupportIcon: { width: 58, height: 58, borderRadius: 18, alignItems: "center", justifyContent: "center", marginBottom: 12 },
  emptyTitle: { fontSize: 15, fontFamily: "Inter_700Bold", textAlign: "center", writingDirection: "rtl" },
  emptyBody: { width: "100%", maxWidth: 680, alignSelf: "center", fontSize: 10, lineHeight: 17, fontFamily: "Inter_400Regular", textAlign: "center", writingDirection: "rtl", marginTop: 5 },
  messagesLanding: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  aiMessages: { flex: 1 },
  aiContent: { padding: 14, flexGrow: 1, justifyContent: "flex-end", gap: 9 },
  aiHeader: { flexDirection: "row-reverse", alignItems: "center", gap: 9, marginBottom: 7 },
  aiAvatar: { width: 43, height: 43, borderRadius: 15, alignItems: "center", justifyContent: "center", position: "relative" },
  aiOnline: { width: 9, height: 9, borderRadius: 5, position: "absolute", bottom: -1, left: -1, borderWidth: 2, borderColor: "#fff" },
  aiHeaderCopy: { flex: 1, alignItems: "flex-end" },
  aiTitle: { width: "100%", fontSize: 13, fontFamily: "Inter_700Bold", textAlign: "right", writingDirection: "rtl" },
  aiSubtitle: { width: "100%", fontSize: 9, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl", marginTop: 2 },
  aiWelcome: { alignItems: "center", justifyContent: "center", paddingVertical: 36, borderTopWidth: 1, borderBottomWidth: 1, borderColor: "#E8ECF2" },
  aiWelcomeIcon: { width: 58, height: 58, borderRadius: 29, alignItems: "center", justifyContent: "center", marginBottom: 12 },
  aiWelcomeTitle: { fontSize: 15, fontFamily: "Inter_700Bold", textAlign: "center", writingDirection: "rtl" },
  aiWelcomeBody: { width: "100%", maxWidth: 680, alignSelf: "center", fontSize: 11, lineHeight: 19, fontFamily: "Inter_400Regular", textAlign: "center", writingDirection: "rtl", marginTop: 6 },
  aiBubble: { maxWidth: "88%", borderWidth: 1, borderRadius: 16, padding: 11 },
  aiBubbleText: { fontSize: 11, lineHeight: 18, fontFamily: "Inter_500Medium", textAlign: "right", writingDirection: "rtl" },
  quickReplies: { borderTopWidth: 1, borderTopColor: "#E8ECF2", paddingHorizontal: 10, paddingTop: 9 },
  quickLabel: { fontSize: 9, fontFamily: "Inter_500Medium", textAlign: "right", writingDirection: "rtl", marginBottom: 6 },
  quickWrap: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 6 },
  quickChip: { borderRadius: 13, paddingHorizontal: 9, paddingVertical: 7 },
  quickText: { fontSize: 9, fontFamily: "Inter_600SemiBold", writingDirection: "rtl" },
  handoffButton: { minHeight: 38, borderRadius: 12, flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 6 },
  handoffText: { fontSize: 10, fontFamily: "Inter_700Bold", writingDirection: "rtl" },
});