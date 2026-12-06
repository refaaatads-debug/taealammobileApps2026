import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAjyal } from '@/hooks/useAjyal';
import { BRAND_ICON, EmptyState, Header, Icon, LoadingBlock, Screen } from '@/components/AjyalUI';
import { BookingRequestCard } from '@/components/BookingRequestCard';
import { getListBookingRequestsQueryKey, getListMyNotificationsQueryKey, getListMySessionsQueryKey, useDecideBookingRequest, useListBookingRequests, useListMySessions } from '@workspace/api-client-react';
import type { BookingRequest } from '@workspace/api-client-react';
import { supabase } from '@/lib/supabase';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import { useQueryClient } from '@tanstack/react-query';
import { useRealtimeReconnect } from '@/lib/useRealtimeReconnect';
import { useCanonicalSessionModes } from '@/hooks/useCanonicalSessionModes';
import { applyBookingRequestStatusUpdate, filterBookingRequestGroupsByStatus, groupBookingRequests } from '@/lib/bookingRequestPresentation';
import { isTeacherBookingNotification, refreshTeacherBookingTaskCounts } from '@/lib/teacherBookingTaskSync';

function isAlreadyClosedBookingRequestError(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const status = 'status' in error
      ? Number((error as { status?: unknown }).status)
      : 'statusCode' in error
        ? Number((error as { statusCode?: unknown }).statusCode)
        : null;
    if (status === 404 || status === 409) return true;
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /\b(?:404|409)\b|already (?:been )?(?:decided|processed)|not found|تمت معالجته|غير موجود/iu.test(message);
}

export default function TeacherRequestsScreen() {
  const colors = useColors();
  const { t, direction, formatNumber } = useAppPreferences();
  const { role, roleResolved, profile } = useAjyal();
  const queryClient = useQueryClient();
  const realtimeStatus = useRealtimeReconnect();
  const [isFocused, setIsFocused] = useState(false);
  useFocusEffect(useCallback(() => {
    setIsFocused(true);
    return () => setIsFocused(false);
  }, []));
  const [decisionFeedback, setDecisionFeedback] = useState<'accepted' | 'rejected' | 'error' | null>(null);
  const [rejectRequestTarget, setRejectRequestTarget] = useState<{ request: BookingRequest; groupCount: number } | null>(null);

  const requestQuery = useListBookingRequests(
    { view: 'incoming' },
    {
      query: {
        enabled: roleResolved && role === 'teacher',
        queryKey: getListBookingRequestsQueryKey({ view: 'incoming' }),
        staleTime: 10_000,
        refetchOnMount: 'always',
        refetchInterval: roleResolved && isFocused && role === 'teacher' ? 15_000 : false,
        refetchOnWindowFocus: true,
        refetchOnReconnect: true,
      },
    },
  );
  const sessionsQuery = useListMySessions({ view: 'upcoming' }, { query: { enabled: roleResolved && role === 'teacher', queryKey: getListMySessionsQueryKey({ view: 'upcoming' }), staleTime: 15_000, refetchOnMount: 'always', refetchOnWindowFocus: true, refetchOnReconnect: true } });
  const historyQuery = useListMySessions({ view: 'past' }, { query: { enabled: roleResolved && role === 'teacher', queryKey: getListMySessionsQueryKey({ view: 'past' }), staleTime: 15_000, refetchOnMount: 'always', refetchOnWindowFocus: true, refetchOnReconnect: true } });
  const rawScheduleSessions = useMemo(
    () => [...new Map([...(sessionsQuery.data ?? []), ...(historyQuery.data ?? [])].map((session) => [session.id, session])).values()],
    [historyQuery.data, sessionsQuery.data],
  );
  const canonicalScheduleSessions = useCanonicalSessionModes(rawScheduleSessions, profile?.id);
  const displayedRequests = useMemo(() => groupBookingRequests(requestQuery.data ?? []), [requestQuery.data]);
  const incomingRequestRows = useMemo(
    () => filterBookingRequestGroupsByStatus(displayedRequests, ['open'], canonicalScheduleSessions),
    [canonicalScheduleSessions, displayedRequests],
  );

  const decisionMutation = useDecideBookingRequest({
    mutation: {
      onSuccess: async (_data, variables) => {
        queryClient.setQueryData<BookingRequest[]>(
          getListBookingRequestsQueryKey({ view: 'incoming' }),
          (currentRequests) => applyBookingRequestStatusUpdate(
            currentRequests,
            { id: variables.id, groupId: variables.data.groupId, status: variables.data.status },
            'teacher',
          ),
        );
        setDecisionFeedback(variables.data.status);
        await Promise.all([
          requestQuery.refetch(),
          sessionsQuery.refetch(),
          historyQuery.refetch(),
          ...(profile?.id ? [refreshTeacherBookingTaskCounts(queryClient, profile.id, getListBookingRequestsQueryKey({ view: 'incoming' }))] : []),
          queryClient.invalidateQueries({ queryKey: getListMyNotificationsQueryKey() }),
          queryClient.invalidateQueries({ queryKey: ['teacher-dashboard'] }),
        ]);
      },
      onError: (error) => {
        if (isAlreadyClosedBookingRequestError(error)) {
          setDecisionFeedback(null);
          void Promise.all([
            requestQuery.refetch(),
            sessionsQuery.refetch(),
            historyQuery.refetch(),
            ...(profile?.id ? [refreshTeacherBookingTaskCounts(queryClient, profile.id, getListBookingRequestsQueryKey({ view: 'incoming' }))] : []),
            queryClient.invalidateQueries({ queryKey: ['teacher-dashboard'] }),
          ]);
          return;
        }
        setDecisionFeedback('error');
        const message = error instanceof Error ? error.message : t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.');
        Alert.alert(t('تعذر تحديث الطلب', 'Could not update request'), message);
      },
    },
  });
  const submitDecision = (request: BookingRequest, status: 'accepted' | 'rejected') => {
    decisionMutation.mutate({
      id: request.id,
      data: { status, groupId: request.groupId ?? undefined },
    });
  };
  const decideRequest = (request: BookingRequest, groupCount: number, status: 'accepted' | 'rejected') => {
    setDecisionFeedback(null);
    if (status !== 'rejected') {
      submitDecision(request, status);
      return;
    }
    setRejectRequestTarget({ request, groupCount });
  };
  const confirmRejectRequest = () => {
    if (!rejectRequestTarget) return;
    const { request } = rejectRequestTarget;
    setRejectRequestTarget(null);
    submitDecision(request, 'rejected');
  };

  useEffect(() => {
    const client = supabase;
    if (!client || !profile?.id || role !== 'teacher') return undefined;
    const topic = `mobile-requests-${role}-${profile.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let channel: ReturnType<typeof client.channel> | null = null;
    let disposed = false;
    try {
      channel = client
        .channel(topic)
        .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'booking_requests',
        }, (payload) => {
          if (payload.eventType === 'UPDATE') {
            const updatedRequest = payload.new as Record<string, unknown>;
            queryClient.setQueryData<BookingRequest[]>(
              getListBookingRequestsQueryKey({ view: 'incoming' }),
              (currentRequests) => applyBookingRequestStatusUpdate(currentRequests, updatedRequest, 'teacher'),
            );
          }
          void queryClient.invalidateQueries({ queryKey: getListBookingRequestsQueryKey({ view: 'incoming' }) });
          void sessionsQuery.refetch();
          void historyQuery.refetch();
        })
        .on('postgres_changes', {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${profile.id}`,
        }, (payload) => {
          const notification = payload.new as Record<string, unknown>;
          if (!isTeacherBookingNotification(notification.type)) return;
          void requestQuery.refetch();
          void sessionsQuery.refetch();
          void historyQuery.refetch();
          void queryClient.invalidateQueries({ queryKey: ['teacher-dashboard'] });
        })
        .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'bookings',
          filter: `teacher_id=eq.${profile.id}`,
        }, () => {
          void queryClient.invalidateQueries({ queryKey: getListBookingRequestsQueryKey({ view: 'incoming' }) });
          void requestQuery.refetch();
          void sessionsQuery.refetch();
          void historyQuery.refetch();
        })
        .subscribe((status) => {
          if (disposed) return;
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            console.warn(`[requests] Realtime channel ${status.toLowerCase()}; retrying and using query refreshes meanwhile.`);
          }
          if (status === 'SUBSCRIBED') {
            void requestQuery.refetch();
            void sessionsQuery.refetch();
            void historyQuery.refetch();
          }
          realtimeStatus.onStatus(status);
        });
    } catch (error) {
      console.warn('[requests] Could not start realtime updates:', error);
    }
    return () => {
      disposed = true;
      if (channel) void client.removeChannel(channel).catch((error) => {
        console.warn('[requests] Could not remove realtime channel:', error);
      });
    };
  }, [historyQuery.refetch, role, profile?.id, queryClient, requestQuery.refetch, sessionsQuery.refetch, realtimeStatus.tick, realtimeStatus.onStatus]);

  const requestCount = incomingRequestRows.length;

  return (
    <Screen scroll={false}>
      <Header title={t('الطلبات', 'Requests')} onBack={() => router.back()} />
      {roleResolved && role !== 'teacher' ? (
        <EmptyState icon="alert-circle" title={t('هذه الصفحة للمعلمين', 'Teachers only')} body={t('صفحة الطلبات مخصصة لحسابات المعلمين.', 'The requests page is for teacher accounts.')} />
      ) : (
        <View style={styles.body}>
          <View style={styles.titleBlock}>
            <View style={styles.titleRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('الإشعارات', 'Notifications')}
                onPress={() => router.push('/notifications' as never)}
                style={({ pressed }) => [styles.bellButton, { backgroundColor: colors.card, borderColor: colors.border }, pressed && styles.pressed]}
              >
                <Icon name="bell" size={17} color={colors.primary} />
              </Pressable>
              <View style={styles.titleCopy}>
                <View style={[styles.countPill, { backgroundColor: colors.teal }]}>
                  <Text style={styles.countPillText}>{requestCount > 0 ? `${formatNumber(requestCount)} ${t('طلبات', 'requests')}` : t('لا طلبات', 'None')}</Text>
                </View>
                <Text style={[styles.title, { color: colors.foreground, writingDirection: direction }]}>{t('الطلبات الجديدة', 'New requests')}</Text>
              </View>
            </View>
            <View style={styles.liveNote}>
              <Text style={[styles.liveNoteText, { color: colors.mutedForeground, writingDirection: direction }]}>{t('جميع المواعيد بتوقيت السعودية. تحديث مباشر — الطلبات تصل لحظياً', 'All times are Saudi time. Live updates — requests arrive instantly')}</Text>
              <View style={styles.liveDot} />
            </View>
          </View>
          {decisionFeedback ? (
            <View style={[styles.decisionFeedback, { backgroundColor: decisionFeedback === 'accepted' ? colors.tealSoft : decisionFeedback === 'rejected' ? colors.goldSoft : colors.accent, borderColor: decisionFeedback === 'accepted' ? colors.teal : decisionFeedback === 'rejected' ? colors.accentForeground : colors.destructive }]}>
              <View style={[styles.decisionFeedbackIcon, { backgroundColor: decisionFeedback === 'accepted' ? colors.teal : decisionFeedback === 'rejected' ? colors.accent : colors.destructive }]}><Icon name={decisionFeedback === 'accepted' ? 'check-circle' : 'alert-circle'} size={17} color={colors.primaryForeground} /></View>
              <Text style={[styles.decisionFeedbackText, { color: decisionFeedback === 'accepted' ? colors.teal : decisionFeedback === 'rejected' ? colors.accentForeground : colors.destructive, writingDirection: direction, textAlign: direction === 'rtl' ? 'right' : 'left' }]}>
                {decisionFeedback === 'accepted'
                  ? t('تم قبول الطلب وتحديث الحجوزات والإشعارات مباشرة.', 'Request accepted. Bookings and notifications were updated immediately.')
                  : decisionFeedback === 'rejected'
                    ? t('تم رفض الطلب وإشعار الطالب مباشرة.', 'Request rejected. The student was notified immediately.')
                    : t('تعذر تحديث الطلب. تحقق من الاتصال وحاول مرة أخرى.', 'The request could not be updated. Check your connection and try again.')}
              </Text>
            </View>
          ) : null}
          {!roleResolved || (requestQuery.isLoading && !requestQuery.data) ? (
            <LoadingBlock />
          ) : requestQuery.isError && !incomingRequestRows.length ? (
            <EmptyState icon="alert-circle" title={t('تعذر تحميل الطلبات', 'Unable to load requests')} body={t('تحقق من اتصالك ثم أعد المحاولة.', 'Check your connection and try again.')} action={t('إعادة المحاولة', 'Try again')} onAction={() => { void requestQuery.refetch(); }} />
          ) : requestCount ? (
            <View style={styles.requests}>
              {incomingRequestRows.map(({ request, count, items }, index) => (
                <BookingRequestCard
                  key={`teacher-request-${request.groupId || request.id}-${request.id}-${index}`}
                  request={request}
                  groupCount={count}
                  groupItems={items}
                  busy={decisionMutation.isPending}
                  onExpired={() => { void requestQuery.refetch(); }}
                  onDecision={(status) => decideRequest(request, count, status)}
                />
              ))}
            </View>
          ) : (
            <View style={styles.emptyState}>
              <Image source={BRAND_ICON} style={styles.emptyLogo} />
              <Text style={[styles.emptyTitle, { color: colors.foreground, writingDirection: direction }]}>{t('لا توجد طلبات جديدة', 'No new requests')}</Text>
              <Text style={[styles.emptyBody, { color: colors.mutedForeground, writingDirection: direction }]}>{t('أحسنت! راجعت جميع الطلبات — سنُشعرك فور وصول طلب جديد', 'All caught up! We will notify you as soon as a new request arrives')}</Text>
            </View>
          )}
        </View>
      )}
      <Modal visible={Boolean(rejectRequestTarget)} transparent animationType="fade" onRequestClose={() => setRejectRequestTarget(null)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={[styles.rejectModalIcon, { backgroundColor: colors.tealSoft }]}>
              <Icon name="alert-triangle" size={22} color={colors.teal} />
            </View>
            <Text style={[styles.modalTitle, { color: colors.foreground, writingDirection: direction }]}>{t('تحذير قبل رفض الطلب', 'Warning before rejecting')}</Text>
            <Text style={[styles.modalBody, { color: colors.mutedForeground, writingDirection: direction }]}>
              {rejectRequestTarget
                ? t(
                  `هل أنت متأكد من رفض طلب ${rejectRequestTarget.request.studentName ? `الطالب ${rejectRequestTarget.request.studentName}` : 'الطالب'}؟ سيتم رفض ${rejectRequestTarget.groupCount > 1 ? 'هذه المواعيد' : 'هذا الموعد'} وإشعار الطالب بذلك، وستعود دقائق الحجز إلى رصيد الطالب. لا يمكن التراجع عن هذا الإجراء.`,
                  `Are you sure you want to reject ${rejectRequestTarget.request.studentName ? `student ${rejectRequestTarget.request.studentName}'s` : 'this student’s'} request? ${rejectRequestTarget.groupCount > 1 ? 'These appointments' : 'This appointment'} will be rejected and the student will be notified. The booking minutes will return to the student’s balance. This cannot be undone.`,
                )
                : ''}
            </Text>
            <View style={styles.modalActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setRejectRequestTarget(null)}
                style={({ pressed }) => [styles.modalButton, { borderColor: colors.border }, pressed && styles.pressed]}
              >
                <Text style={[styles.modalButtonText, { color: colors.mutedForeground }]}>{t('تراجع', 'Go back')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={decisionMutation.isPending}
                onPress={confirmRejectRequest}
                style={({ pressed }) => [styles.modalButton, { backgroundColor: decisionMutation.isPending ? colors.muted : colors.destructive }, pressed && styles.pressed]}
              >
                <Text style={[styles.modalButtonText, { color: colors.destructiveForeground }]}>
                  {decisionMutation.isPending ? t('جارٍ الرفض…', 'Rejecting…') : t('تأكيد الرفض', 'Confirm rejection')}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, paddingHorizontal: 18, paddingTop: 8 },
  titleBlock: { paddingTop: 8, paddingBottom: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  bellButton: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  titleCopy: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  countPill: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4 },
  countPillText: { fontSize: 12, color: '#FFFFFF', fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  title: { fontSize: 20, fontFamily: 'Inter_700Bold' },
  liveNote: { flexDirection: 'row', alignItems: 'center', gap: 6, justifyContent: 'flex-end', marginTop: 6 },
  liveNoteText: { fontSize: 11.5, fontFamily: 'Inter_400Regular', textAlign: 'right' },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#21C45D' },
  decisionFeedback: { borderRadius: 14, borderWidth: 1, padding: 10, flexDirection: 'row-reverse', alignItems: 'center', gap: 8, marginBottom: 10 },
  decisionFeedbackIcon: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  decisionFeedbackText: { flex: 1, fontSize: 11, lineHeight: 17, fontFamily: 'Inter_600SemiBold' },
  requests: { gap: 8, paddingBottom: 24 },
  emptyState: { alignItems: 'center', marginTop: 90, paddingHorizontal: 32 },
  emptyLogo: { width: 120, height: 120, opacity: 0.9 },
  emptyTitle: { fontSize: 18, fontFamily: 'Inter_700Bold', marginTop: 28 },
  emptyBody: { fontSize: 13, fontFamily: 'Inter_400Regular', textAlign: 'center', marginTop: 10, lineHeight: 22 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(9, 18, 34, 0.55)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  modalCard: { width: '100%', borderRadius: 18, borderWidth: 1, padding: 18, gap: 10 },
  rejectModalIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  modalTitle: { fontSize: 15, fontFamily: 'Inter_700Bold', textAlign: 'center', writingDirection: 'rtl' },
  modalBody: { fontSize: 12, lineHeight: 20, fontFamily: 'Inter_400Regular', textAlign: 'center', writingDirection: 'rtl' },
  modalActions: { flexDirection: 'row-reverse', gap: 8, marginTop: 4 },
  modalButton: { flex: 1, minHeight: 42, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  modalButtonText: { fontSize: 12, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  pressed: { opacity: 0.72 },
});
