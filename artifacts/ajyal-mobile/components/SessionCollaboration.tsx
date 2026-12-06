import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { Icon } from '@/components/AjyalUI';
import type { SessionDataMessage } from '@/hooks/useSessionAgora';
import { customFetch } from '@workspace/api-client-react';
import { attemptSessionChatInsert } from '@/lib/sessionChatSend';

type ChatMessage = {
  id: string;
  sender_id: string;
  content: string;
  created_at?: string | null;
};

type SessionCollaborationProps = {
  bookingId: string;
  userId?: string;
  sendDataMessage: (message: SessionDataMessage) => void;
  dataChannelState: 'closed' | 'connecting' | 'open';
  variant?: 'b';
};

function messageDate(value?: string | null) {
  if (!value) return 'الآن';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'الآن'
    : new Intl.DateTimeFormat('ar-SA', { hour: 'numeric', minute: '2-digit' }).format(date);
}

export function SessionCollaboration({
  bookingId,
  userId,
  sendDataMessage,
  dataChannelState,
  variant,
}: SessionCollaborationProps) {
  const colors = useColors();
  const { user } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [recipientId, setRecipientId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const threadBookingIdsRef = useRef<Set<string>>(new Set([bookingId]));

  useEffect(() => {
    if (!supabase || !bookingId) return;
    let active = true;
    const client = supabase;
    const channel = client
      .channel(`session-chat-${bookingId}-${Date.now()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, (payload) => {
        const message = payload.new as ChatMessage & { booking_id?: string };
        if (!message.booking_id || !threadBookingIdsRef.current.has(String(message.booking_id))) return;
        setMessages((current) => current.some((item) => String(item.id) === String(message.id)) ? current : [...current, message].slice(-500));
      });
    try {
      channel.subscribe((status: string) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn('تعذر تحديث محادثة الجلسة فورياً:', status);
        }
      });
    } catch (error) {
      console.warn('تعذر تهيئة محادثة الجلسة:', error);
    }

    setLoading(true);
    setLoadError(null);
    void (async () => {
      const { data: booking, error: bookingError } = await client
        .from('bookings')
        .select('student_id,teacher_id')
        .eq('id', bookingId)
        .maybeSingle();
      if (!active) return;
      if (bookingError || !booking) {
        setMessages([]);
        setLoadError(bookingError?.message ?? 'تعذر تحميل بيانات الجلسة.');
        setLoading(false);
        return;
      }

      const participantId = user?.id ?? userId;
      const nextRecipientId = String(booking.student_id) === participantId
        ? String(booking.teacher_id)
        : String(booking.student_id);
      setRecipientId(nextRecipientId);
      const { data: visibleBookings, error: visibleBookingsError } = participantId
        ? await client
          .from('bookings')
          .select('id,student_id,teacher_id')
          .or(`student_id.eq.${participantId},teacher_id.eq.${participantId}`)
        : { data: [], error: null };
      if (!active) return;
      const allBookingIds = new Set<string>([bookingId]);
      if (!visibleBookingsError) {
        for (const row of visibleBookings ?? []) {
          const samePair = (
            String(row.student_id) === String(booking.student_id) && String(row.teacher_id) === String(booking.teacher_id)
          ) || (
            String(row.student_id) === String(booking.teacher_id) && String(row.teacher_id) === String(booking.student_id)
          );
          if (samePair && row.id) allBookingIds.add(String(row.id));
        }
      }
      threadBookingIdsRef.current = allBookingIds;

      const oneYearAgo = new Date();
      oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
      const result = await client
        .from('chat_messages')
        .select('id,sender_id,content,created_at')
        .in('booking_id', [...allBookingIds])
        .gte('created_at', oneYearAgo.toISOString())
        .order('created_at', { ascending: true });
      if (!active) return;
       if (result.error) {
         setMessages([]);
         setLoadError(result.error.message || 'تعذر تحميل سجل المحادثة.');
       } else {
         setMessages((result.data ?? []) as ChatMessage[]);
         setLoadError(null);
       }
      setLoading(false);
    })();

    return () => {
      active = false;
      threadBookingIdsRef.current = new Set();
      void client.removeChannel(channel);
    };
  }, [bookingId, reloadToken]);

  useEffect(() => {
    if (dataChannelState === 'open') {
      // The whiteboard is rendered in the main media stage. Requesting the
      // current state here still supports students who join after drawing began.
      sendDataMessage({ type: 'whiteboard-request', event: 'whiteboard-request', kind: 'whiteboard-request' });
    }
  }, [dataChannelState, sendDataMessage]);

  const chatScrollRef = useRef<ScrollView>(null);

  const sendMessage = async () => {
    const content = draft.trim();
    const senderId = user?.id ?? userId;
    const client = supabase;
    if (!client || !senderId || !bookingId || !content || sending) return;
    setSending(true);
    setSendError(null);
    try {
      const result = await attemptSessionChatInsert<ChatMessage>(() => client
        .from('chat_messages')
        .insert({ booking_id: bookingId, sender_id: senderId, content })
        .select('id,sender_id,content,created_at')
        .single());
      if (!result.ok) {
        setSendError('تعذر إرسال الرسالة. تحقق من الاتصال وحاول مرة أخرى.');
        return;
      }
      const message = result.message as ChatMessage;
      setMessages((current) => current.some((item) => String(item.id) === String(message.id)) ? current : [...current, message].slice(-100));
      setDraft('');
      if (recipientId) {
        await customFetch<{ delivered: boolean }>('/api/push/messages', {
          method: 'POST',
          body: JSON.stringify({ bookingId, recipientId, kind: 'text' }),
        }).catch(() => undefined);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={[styles.container, { backgroundColor: colors.card, borderColor: colors.border }, variant === 'b' && styles.containerB]}>
      {variant === 'b' ? (
        <Text style={styles.titleB}>محادثة الجلسة</Text>
      ) : (
      <View style={[styles.chatHeader, { borderBottomColor: colors.border }]}>
        <Icon name="message-circle" size={15} color={colors.teal} />
        <Text style={[styles.chatHeaderText, { color: colors.foreground }]}>محادثة الجلسة</Text>
        <Text style={[styles.chatStatus, { color: colors.mutedForeground }]}>
          {dataChannelState === 'open' ? 'مزامنة الجلسة جاهزة' : 'المحادثة متاحة'}
        </Text>
      </View>
      )}
      <View style={styles.chatPanel}>
        <ScrollView
          ref={chatScrollRef}
          style={styles.chatScroll}
          contentContainerStyle={styles.chatScrollContent}
          onContentSizeChange={() => chatScrollRef.current?.scrollToEnd({ animated: false })}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
        >
        {loading ? <ActivityIndicator color={colors.teal} /> : loadError ? (
          <View style={styles.errorState}>
            <Icon name="alert-circle" size={18} color={colors.destructive} />
            <Text style={[styles.emptyText, { color: colors.destructive }]}>{loadError}</Text>
            <Pressable onPress={() => { setLoadError(null); setLoading(true); setReloadToken((current) => current + 1); }} style={[styles.retryButton, { borderColor: colors.border }]}>
              <Text style={[styles.retryText, { color: colors.teal }]}>إعادة المحاولة</Text>
            </Pressable>
          </View>
        ) : messages.length ? messages.map((message) => (
          <View key={String(message.id)} style={[styles.message, { alignSelf: message.sender_id === userId ? 'flex-end' : 'flex-start', backgroundColor: message.sender_id === userId ? colors.tealSoft : colors.muted }]}>
            <Text style={[styles.messageText, { color: colors.foreground }]}>{message.content}</Text>
            <Text style={[styles.messageDate, { color: colors.mutedForeground }]}>{messageDate(message.created_at)}</Text>
          </View>
        )) : <Text style={[styles.emptyText, { color: colors.mutedForeground }, variant === 'b' && styles.emptyTextB]}>لا توجد رسائل داخل هذه الجلسة بعد.</Text>}
        </ScrollView>
        {sendError ? (
          <Text accessibilityLiveRegion="polite" style={[styles.sendError, { color: colors.destructive }]}>
            {sendError}
          </Text>
        ) : null}
        <View style={[styles.composer, { borderColor: colors.border, backgroundColor: colors.background }, variant === 'b' && styles.composerB]}>
          <Pressable testID="send-session-message" disabled={sending || !draft.trim()} onPress={() => void sendMessage()} style={[styles.sendButton, { backgroundColor: sending || !draft.trim() ? colors.muted : colors.primary }, variant === 'b' && styles.sendButtonB, variant === 'b' && { backgroundColor: '#173E8C' }]}>
            <Icon name="send" size={15} color={variant === 'b' ? '#FFFFFF' : sending || !draft.trim() ? colors.mutedForeground : colors.primaryForeground} />
          </Pressable>
          <TextInput value={draft} onChangeText={(value) => { setDraft(value); setSendError(null); }} placeholder="اكتب رسالة مرتبطة بالجلسة…" placeholderTextColor={colors.mutedForeground} textAlign="right" style={[styles.input, { color: colors.foreground }, variant === 'b' && styles.inputB]} multiline />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { borderRadius: 18, borderWidth: 1, padding: 10, marginTop: 14, marginBottom: 12 },
  chatHeader: { minHeight: 34, borderBottomWidth: 1, flexDirection: 'row-reverse', alignItems: 'center', gap: 6, marginBottom: 10, paddingBottom: 8 },
  chatHeaderText: { fontSize: 12, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  chatStatus: { flex: 1, textAlign: 'left', fontSize: 9, fontFamily: 'Inter_400Regular', writingDirection: 'rtl' },
  chatPanel: { gap: 8 },
  chatScroll: { maxHeight: 260, flexGrow: 0 },
  chatScrollContent: { gap: 8, flexGrow: 1, justifyContent: 'flex-end' },
  message: { maxWidth: '86%', borderRadius: 12, paddingHorizontal: 11, paddingVertical: 8 },
  messageText: { textAlign: 'right', writingDirection: 'rtl', fontSize: 12, lineHeight: 18, fontFamily: 'Inter_400Regular' },
  messageDate: { textAlign: 'right', fontSize: 9, marginTop: 3, fontFamily: 'Inter_400Regular' },
  emptyText: { textAlign: 'center', paddingVertical: 18, fontSize: 11, fontFamily: 'Inter_400Regular' },
  errorState: { alignItems: 'center', paddingVertical: 18, gap: 5 },
  sendError: { textAlign: 'right', writingDirection: 'rtl', fontSize: 11, fontFamily: 'Inter_600SemiBold' },
  retryButton: { borderWidth: 1, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 7 },
  retryText: { fontSize: 10, fontFamily: 'Inter_700Bold' },
  composer: { minHeight: 45, borderRadius: 12, borderWidth: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, marginTop: 5 },
  input: { flex: 1, minHeight: 38, maxHeight: 80, paddingHorizontal: 9, fontSize: 12, fontFamily: 'Inter_400Regular' },
  containerB: { borderRadius: 18, paddingVertical: 12, paddingHorizontal: 14, marginTop: 10, marginBottom: 12 },
  titleB: { fontSize: 14, fontFamily: 'Inter_700Bold', color: '#173E8C', textAlign: 'right', writingDirection: 'rtl', marginBottom: 6 },
  emptyTextB: { textAlign: 'right', writingDirection: 'rtl', fontSize: 12, color: '#6B7A8D', paddingVertical: 0, marginBottom: 4 },
  composerB: { borderWidth: 0, backgroundColor: 'transparent', minHeight: 0, paddingHorizontal: 0, marginTop: 0, gap: 8 },
  inputB: { backgroundColor: '#F4F6F8', borderRadius: 14, minHeight: 0, paddingVertical: 8, paddingHorizontal: 12, fontSize: 12 },
  sendButtonB: { width: 32, height: 32, borderRadius: 16 },
  sendButton: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
});