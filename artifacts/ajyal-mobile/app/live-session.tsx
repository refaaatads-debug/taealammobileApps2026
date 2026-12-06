import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, BackHandler, Easing, Image, Modal, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useColors } from '@/hooks/useColors';
import { useInternalCall } from '@/contexts/InternalCallContext';
import { useAjyal } from '@/hooks/useAjyal';
import { useSessionAgora } from '@/hooks/useSessionAgora';
import { customFetch } from '@workspace/api-client-react';
import { SessionVideo } from '@/components/SessionVideo';
import { SessionCollaboration } from '@/components/SessionCollaboration';
import { SessionWhiteboard, normalizeWhiteboardAction, type WhiteboardAction } from '@/components/SessionWhiteboard';
import type { SessionDataMessage } from '@/hooks/useSessionAgora';
import {
  readPlatformWhiteboardPermission,
  readPlatformWhiteboardVisibility,
  resolveWhiteboardStateVisibility,
} from '@/lib/sessionWhiteboardProtocol';
import { filterClearedWhiteboardActions, whiteboardActionSignature } from '@/lib/sessionWhiteboardState';
import { getListBookingRequestsQueryKey, getListMySessionsQueryKey, useGetStudentDashboard, useListMySessions } from '@workspace/api-client-react';
import { BRAND_ICON, Header, Icon, Screen } from '@/components/AjyalUI';
import { supabase } from '@/lib/supabase';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { shouldRedirectFromLiveSession } from '@/lib/liveSessionRoute';
import { isSessionEnded, type SessionLifecycleSnapshot } from '@/lib/sessionLifecycle';
import { createSessionEndBroadcast, isSessionEndBroadcastFromPeer, waitForSessionEndConfirmation } from '@/lib/sessionEnd';
import { withTimeout } from '@/lib/asyncTimeout';
import { createRateLimitedQueue, type RateLimitedQueue } from '@/lib/sessionThrottle';
import { getMobileSessionExitCopy } from '@/lib/mobileSessionPolicy';
import {
  getFinalSessionElapsed,
  isSessionTimerPeerReady,
  parseSessionTimerSync,
  type SessionTimerSync,
} from '@/lib/sessionTimer';

type LiveSessionLifecycle = SessionLifecycleSnapshot & {
  startedAt: string | null;
  sessionStatus: string | null;
  bookingStatus: string | null;
  deliveryMode: string | null;
  studentId: string | null;
  teacherId: string | null;
};

function formatElapsed(seconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safeSeconds / 60).toString().padStart(2, '0')}:${(safeSeconds % 60).toString().padStart(2, '0')}`;
}

/** Session screen design B (approved by the user): light page, gradient hero, white cards. Student-facing states only. */
const B_BG = '#F4F6F8';
const B_NAVY = '#173E8C';
const B_TEAL = '#2E9E79';
const B_MUTED = '#6B7A8D';
const B_GREEN = '#16C260';
const B_AMBER = '#B97A12';
const B_AMBER_SOFT = '#FDF3E3';
const B_BLUE_SOFT = '#EDF3FB';
const B_RED = '#EA3E3E';
const B_STAGE_H = 186;

/** Soft pulsing status dot used on the session hero and connection row. */
function PulseDot({ color = B_GREEN }: { color?: string }) {
  const t = React.useRef(new Animated.Value(1)).current;
  React.useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(t, { toValue: 0.45, duration: 800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(t, { toValue: 1, duration: 800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [t]);
  return <Animated.View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color, opacity: t }} />;
}

export default function LiveSessionScreen() {
  const colors = useColors();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const { width: viewportWidth } = useWindowDimensions();
  const { profile, role } = useAjyal();
  const sessionExitCopy = getMobileSessionExitCopy();
  const params = useLocalSearchParams<{ booking?: string }>();
  const { call, endCall, clearCall } = useInternalCall();
  const isStudent = role === 'student';
  const sessionsQuery = useListMySessions(
    { view: 'upcoming' },
    {
      query: {
        queryKey: getListMySessionsQueryKey({ view: 'upcoming' }),
        staleTime: 60_000,
        refetchOnReconnect: false,
        refetchOnWindowFocus: false,
      },
    },
  );
  const bookingId = typeof params.booking === 'string' ? params.booking : undefined;
  const session = sessionsQuery.data?.find((item) => item.id === bookingId);
  const isActive = call?.status === 'active';
  const isCurrentCall = Boolean(bookingId && call?.roomId === bookingId);
  const isSessionCallActive = isActive && isCurrentCall;
  const isActiveRef = useRef(isSessionCallActive);
  const isCurrentCallRef = useRef(isCurrentCall);
  // Set when the screen unmounts because of the automatic terminal-booking
  // redirect (as opposed to the user leaving): the unmount cleanup then keeps
  // the active internal call alive instead of ending it.
  const autoRedirectedRef = useRef(false);
  const sessionJoinNotificationBookingRef = useRef<string | null>(null);
  const [lifecycle, setLifecycle] = useState<LiveSessionLifecycle>({
    startedAt: null,
    endedAt: null,
    durationSeconds: null,
    sessionStatus: null,
    bookingStatus: null,
    deliveryMode: null,
    studentId: null,
    teacherId: null,
  });
  const [lifecycleLoadedFor, setLifecycleLoadedFor] = useState<string | null>(null);
  const [joinRequested, setJoinRequested] = useState(false);
  const [whiteboardActions, setWhiteboardActions] = useState<WhiteboardAction[]>([]);
  const whiteboardActionsRef = useRef<WhiteboardAction[]>([]);
  const knownWhiteboardActionsRef = useRef<Map<string, WhiteboardAction>>(new Map());
  const clearedWhiteboardSignaturesRef = useRef<Set<string>>(new Set());
  const [whiteboardVisible, setWhiteboardVisible] = useState(false);
  const [whiteboardCanDraw, setWhiteboardCanDraw] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [timerSyncReceived, setTimerSyncReceived] = useState(false);
  const [teacherSyncSeen, setTeacherSyncSeen] = useState(false);
  const [displayScale, setDisplayScale] = useState(1);
  const [handRaised, setHandRaised] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenControlsVisible, setFullscreenControlsVisible] = useState(false);
  const fullscreenControlsSideInset = Math.max(
    12,
    insets.left + 12,
    insets.right + 12,
    (viewportWidth - 960) / 2,
  );
  const latestTimerSyncRef = useRef<SessionTimerSync | null>(null);
  const timerPeerReadyRef = useRef(false);
  const lifecycleRefreshInFlightRef = useRef(false);
  const sessionStatusChannelRef = useRef<any>(null);
  const sessionStatusChannelReadyRef = useRef(false);
  const sessionEndHandlerRef = useRef<(payload: unknown) => void>(() => undefined);
  useEffect(() => {
    setFullscreenControlsVisible(isFullscreen && whiteboardVisible);
  }, [isFullscreen, whiteboardVisible]);
  useEffect(() => {
    whiteboardActionsRef.current = [];
    knownWhiteboardActionsRef.current.clear();
    clearedWhiteboardSignaturesRef.current.clear();
    setWhiteboardActions([]);
    setWhiteboardVisible(false);
    setWhiteboardCanDraw(false);
  }, [bookingId]);
  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    const applyOrientation = async () => {
      if (isFullscreen) {
        await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
      } else {
        await ScreenOrientation.unlockAsync();
      }
    };
    void applyOrientation().catch(() => undefined);
    return () => {
      if (isFullscreen) void ScreenOrientation.unlockAsync().catch(() => undefined);
    };
  }, [isFullscreen]);
  const refreshLifecycle = useCallback(async (): Promise<LiveSessionLifecycle | null> => {
    if (!supabase || !bookingId) return null;
    if (lifecycleRefreshInFlightRef.current) return null;
    lifecycleRefreshInFlightRef.current = true;
    try {
      const [{ data: sessionRow, error: sessionError }, { data: bookingRow, error: bookingError }] = await Promise.all([
        supabase.from('sessions').select('started_at, ended_at, duration_seconds').eq('booking_id', bookingId).maybeSingle(),
        supabase.from('bookings').select('status, session_status, delivery_mode, student_id, teacher_id').eq('id', bookingId).maybeSingle(),
      ]);
      if (sessionError) throw sessionError;
      if (bookingError) throw bookingError;
      const snapshot = {
        startedAt: typeof sessionRow?.started_at === 'string' ? sessionRow.started_at : null,
        endedAt: typeof sessionRow?.ended_at === 'string' ? sessionRow.ended_at : null,
        durationSeconds: typeof sessionRow?.duration_seconds === 'number' ? sessionRow.duration_seconds : null,
        sessionStatus: typeof bookingRow?.session_status === 'string' ? bookingRow.session_status : null,
        bookingStatus: typeof bookingRow?.status === 'string' ? bookingRow.status : null,
        deliveryMode: typeof bookingRow?.delivery_mode === 'string' ? bookingRow.delivery_mode : null,
        studentId: typeof bookingRow?.student_id === 'string' ? bookingRow.student_id : null,
        teacherId: typeof bookingRow?.teacher_id === 'string' ? bookingRow.teacher_id : null,
      };
      setLifecycle(snapshot);
      setLifecycleLoadedFor(bookingId);
      return snapshot;
    } finally {
      lifecycleRefreshInFlightRef.current = false;
    }
  }, [bookingId]);
  useEffect(() => {
    if (!shouldRedirectFromLiveSession(
      Boolean(bookingId && lifecycleLoadedFor === bookingId),
      bookingId,
      lifecycle.bookingStatus,
      lifecycle.endedAt ? 'ended' : lifecycle.sessionStatus,
      lifecycle.deliveryMode,
    )) return;
    // An automatic redirect is not the user leaving the call: flag it so the
    // unmount cleanup below keeps an active internal call alive instead of
    // ending it server-side (the call overlay takes over once this screen
    // unmounts).
    autoRedirectedRef.current = true;
    router.replace('/(tabs)/bookings');
  }, [bookingId, lifecycle.bookingStatus, lifecycle.deliveryMode, lifecycle.endedAt, lifecycle.sessionStatus, lifecycleLoadedFor]);
  const isBookingStudent = Boolean(isStudent && profile?.id && lifecycle.studentId === profile.id);
  const canStudentJoin = Boolean(
    isBookingStudent
      && lifecycle.sessionStatus === 'in_progress'
      && !lifecycle.endedAt,
  );
  // Internal calls are a separate notification/audio system. They must never
  // authorize the session media path; the student explicitly joins the room.
  const shouldJoin = Boolean(canStudentJoin && bookingId && profile?.id && joinRequested);
  const studentDashboardQuery = useGetStudentDashboard({
    query: {
      queryKey: ['student-dashboard'],
      enabled: Boolean(isStudent && shouldJoin),
      staleTime: 60_000,
      refetchOnReconnect: false,
      refetchOnWindowFocus: false,
    },
  });
  const replaceWhiteboardActions = useCallback((actions: WhiteboardAction[]) => {
    whiteboardActionsRef.current = actions;
    setWhiteboardActions(actions);
  }, []);
  const appendWhiteboardAction = useCallback((action: WhiteboardAction) => {
    const signature = whiteboardActionSignature(action);
    knownWhiteboardActionsRef.current.set(signature, action);
    clearedWhiteboardSignaturesRef.current.delete(signature);
    replaceWhiteboardActions([...whiteboardActionsRef.current, action].slice(-160));
  }, [replaceWhiteboardActions]);
  const handleDataMessage = useCallback((message: SessionDataMessage) => {
    const messageTypeCandidates = [message.type, message.event, message.kind, message.messageType]
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
    const messageType = (
      messageTypeCandidates.find((value) => /whiteboard|screen[-_:]?share|timer|hand[-_:]?raise/i.test(value))
      ?? messageTypeCandidates[0]
      ?? ''
    )
      .trim()
      .toLowerCase()
      .replace(/[_:]/g, '-');
    const boardVisibility = readPlatformWhiteboardVisibility(message);
    const platformPermission = readPlatformWhiteboardPermission(message);
    const parseRecord = (value: unknown): Record<string, unknown> | null => {
      if (typeof value === 'string') {
        try {
          const parsed = JSON.parse(value);
          return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? parsed as Record<string, unknown>
            : null;
        } catch {
          return null;
        }
      }
      return value && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : null;
    };
    const messagePayload = parseRecord(message.payload);
    const messageData = parseRecord(message.data);
    const messageDetail = parseRecord(message.detail);
    const payloadData = parseRecord(messagePayload?.data);
    const dataData = parseRecord(messageData?.data);
    const nestedRecords = [
      message,
      messagePayload,
      messageData,
      messageDetail,
      payloadData,
      dataData,
      parseRecord(messagePayload?.permission),
      parseRecord(messagePayload?.permissions),
      parseRecord(messagePayload?.student),
      parseRecord(messageData?.permission),
      parseRecord(messageData?.permissions),
      parseRecord(messageData?.student),
      parseRecord(payloadData?.permission),
      parseRecord(payloadData?.permissions),
      parseRecord(dataData?.permission),
      parseRecord(dataData?.permissions),
    ].filter((source): source is Record<string, unknown> => Boolean(source));
    const enabled = message.enabled === true
      || message.active === true
      || message.isSharing === true
      || messagePayload?.enabled === true
      || messagePayload?.active === true
      || messagePayload?.isSharing === true
      || messageData?.enabled === true
      || messageData?.active === true
      || messageData?.isSharing === true;
    const boardAction = normalizeWhiteboardAction(
      message.action
      ?? messagePayload?.action
      ?? messageData?.action
      ?? payloadData?.action
      ?? dataData?.action
      ?? (Array.isArray(message.points) ? message : null)
      ?? (messagePayload && Array.isArray(messagePayload.points) ? messagePayload : null)
      ?? (messageData && Array.isArray(messageData.points) ? messageData : null)
      ?? (payloadData && Array.isArray(payloadData.points) ? payloadData : null)
      ?? (dataData && Array.isArray(dataData.points) ? dataData : null)
      ?? (messageType === 'path' || messageType === 'draw' ? message : null),
    );
    const boardActions = message.actions
      ?? messagePayload?.actions
      ?? message.whiteboardData
      ?? message.whiteboard_data
      ?? messagePayload?.whiteboardData
      ?? messagePayload?.whiteboard_data
      ?? messageData?.whiteboardData
      ?? messageData?.whiteboard_data
      ?? payloadData?.whiteboardData
      ?? payloadData?.whiteboard_data
      ?? dataData?.whiteboardData
      ?? dataData?.whiteboard_data;
    const explicitPermissionKeys = [
      'canWrite',
      'allowStudentDrawing',
      'studentCanDraw',
      'canEdit',
      'editable',
      'writeEnabled',
      'can_write',
      'allow_student_drawing',
      'student_can_draw',
    ];
    const genericPermissionKeys = ['enabled', 'allowed', 'permitted'];
    const readBoolean = (keys: string[]) => nestedRecords.reduce<boolean | undefined>((current, source) => {
      if (typeof current === 'boolean') return current;
      for (const key of keys) {
        if (typeof source[key] === 'boolean') return source[key] as boolean;
      }
      return undefined;
    }, undefined);
    const explicitPermissionValue = readBoolean(explicitPermissionKeys);
    const isPermissionMessage = (
      (messageType.includes('whiteboard') && (
        messageType.includes('permission')
        || messageType.includes('access')
        || messageType.includes('edit')
        || messageType.includes('write')
      ))
      || messageType === 'student-can-draw'
      || messageType === 'student-whiteboard-access'
    );
    const permissionValue = platformPermission
      ?? explicitPermissionValue
      ?? (isPermissionMessage ? readBoolean(genericPermissionKeys) : undefined);
    if (
      typeof permissionValue === 'boolean'
      && (platformPermission !== null || isPermissionMessage || explicitPermissionValue !== undefined)
    ) {
      setWhiteboardCanDraw(permissionValue);
      if (permissionValue && !messageType.includes('state') && !messageType.includes('sync')) {
        setWhiteboardVisible(true);
      }
    }
    if (messageType === 'timer-sync') {
      const timerSync = parseSessionTimerSync(message);
      if (timerSync) {
        latestTimerSyncRef.current = timerSync;
        // The teacher's own message proves the teacher is here, whatever the mic state.
        setTeacherSyncSeen(true);
        if (timerPeerReadyRef.current) {
          setElapsedSeconds(timerSync.elapsed);
          setTimerSyncReceived(true);
        }
      }
    } else if (
      boardAction
      && (messageType.includes('whiteboard') || messageType === 'path' || messageType === 'draw')
    ) {
      appendWhiteboardAction(boardAction);
      setWhiteboardVisible(true);
    } else if (
      (messageType === 'whiteboard-state'
        || messageType === 'whiteboard-sync'
        || messageType === 'whiteboard-data'
        || messageType === 'whiteboard-update')
      && Array.isArray(boardActions)
    ) {
      const actions = boardActions
        .map(normalizeWhiteboardAction)
        .filter((action): action is WhiteboardAction => Boolean(action));
      actions.forEach((action) => knownWhiteboardActionsRef.current.set(whiteboardActionSignature(action), action));
      replaceWhiteboardActions(filterClearedWhiteboardActions(actions, clearedWhiteboardSignaturesRef.current));
      setWhiteboardVisible(resolveWhiteboardStateVisibility(boardVisibility));
    } else if (messageType === 'whiteboard-clear' || messageType === 'whiteboard-reset') {
      knownWhiteboardActionsRef.current.forEach((_action, signature) => clearedWhiteboardSignaturesRef.current.add(signature));
      replaceWhiteboardActions([]);
      setWhiteboardVisible(true);
    } else if (messageType === 'whiteboard-undo') {
      const current = whiteboardActionsRef.current;
      const removed = current[current.length - 1];
      if (removed) clearedWhiteboardSignaturesRef.current.add(whiteboardActionSignature(removed));
      replaceWhiteboardActions(current.slice(0, -1));
      setWhiteboardVisible(true);
    } else if (
      messageType === 'whiteboard-open'
      || messageType === 'whiteboard-start'
      || messageType === 'whiteboard-show'
    ) {
      setWhiteboardVisible(true);
    } else if (messageType === 'whiteboard-toggle' && boardVisibility !== null) {
      setWhiteboardVisible(boardVisibility);
    } else if (
      (messageType === 'screen-share-status' && enabled)
      || messageType === 'screen-share-start'
      || messageType === 'screen-share'
      || messageType === 'screen-share-state'
      || messageType === 'screen-share-toggle'
    ) {
      setWhiteboardVisible(false);
    }
  }, [appendWhiteboardAction, replaceWhiteboardActions]);
  const rtc = useSessionAgora({
    bookingId,
    userId: profile?.id,
    enabled: shouldJoin && isStudent,
    onDataMessage: handleDataMessage,
  });
  const whiteboardSendContextRef = useRef({
    userId: profile?.id,
    sendDataMessage: rtc.sendDataMessage,
    dataChannelOpen: rtc.dataChannelState === 'open',
  });
  whiteboardSendContextRef.current = {
    userId: profile?.id,
    sendDataMessage: rtc.sendDataMessage,
    dataChannelOpen: rtc.dataChannelState === 'open',
  };
  const pendingWhiteboardActionsRef = useRef<WhiteboardAction[]>([]);
  const whiteboardActionQueueRef = useRef<RateLimitedQueue<WhiteboardAction> | null>(null);
  if (!whiteboardActionQueueRef.current) {
    whiteboardActionQueueRef.current = createRateLimitedQueue((action) => {
      const { userId, sendDataMessage, dataChannelOpen } = whiteboardSendContextRef.current;
      if (!dataChannelOpen) {
        pendingWhiteboardActionsRef.current = [
          ...pendingWhiteboardActionsRef.current.slice(-159),
          action,
        ];
        return;
      }
      sendDataMessage({
        type: 'whiteboard-action',
        event: 'whiteboard-action',
        kind: 'whiteboard-action',
        action,
        points: action.points,
        color: action.color,
        lineWidth: action.lineWidth,
        userId,
        timestamp: Date.now(),
      });
    }, 25);
  }
  useEffect(() => {
    whiteboardActionQueueRef.current?.clear();
    pendingWhiteboardActionsRef.current = [];
    return () => {
      whiteboardActionQueueRef.current?.clear();
      pendingWhiteboardActionsRef.current = [];
    };
  }, [bookingId]);
  useEffect(() => {
    if (rtc.dataChannelState !== 'open') return;
    const pending = pendingWhiteboardActionsRef.current.splice(0);
    pending.forEach((action) => whiteboardActionQueueRef.current?.enqueue(action));
  }, [bookingId, rtc.dataChannelState]);
  const timerPeerReady = isSessionTimerPeerReady({
    connectionState: rtc.connectionState,
    transportProvider: rtc.transportProvider,
    remoteUid: rtc.agoraRemoteUid,
    teacherSyncSeen,
  });
  useEffect(() => {
    if (rtc.connectionState === 'disconnected' || rtc.connectionState === 'failed') setTeacherSyncSeen(false);
  }, [rtc.connectionState]);
  useEffect(() => {
    timerPeerReadyRef.current = timerPeerReady;
    if (!timerPeerReady) {
      setTimerSyncReceived(false);
      return;
    }
    const latest = latestTimerSyncRef.current;
    if (latest) {
      setElapsedSeconds(latest.elapsed);
      setTimerSyncReceived(true);
    }
  }, [timerPeerReady]);
  useEffect(() => {
    const finalElapsed = getFinalSessionElapsed(lifecycle);
    if (finalElapsed === null) return;
    setElapsedSeconds(finalElapsed);
    setTimerSyncReceived(true);
  }, [lifecycle.endedAt, lifecycle.durationSeconds]);
  useEffect(() => {
    if (
      !shouldJoin
      || rtc.connectionState !== 'connected'
      || !bookingId
      || !lifecycle.teacherId
      || sessionJoinNotificationBookingRef.current === bookingId
    ) {
      return;
    }

    sessionJoinNotificationBookingRef.current = bookingId;
    let cancelled = false;
    let attempts = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const notifyTeacher = async () => {
      try {
        const result = await customFetch<{ delivered: boolean }>('/api/push/notifications', {
          method: 'POST',
          body: JSON.stringify({
            recipientId: lifecycle.teacherId,
            title: 'انضم الطالب إلى الجلسة',
            body: 'انضم الطالب إلى الجلسة. يمكنك متابعة الجلسة من لوحة التحكم.',
            type: 'session_join',
            route: '/bookings',
            bookingId,
          }),
        });
        if (result.delivered) return;
        throw new Error('The session join notification was not accepted.');
      } catch (error) {
        if (cancelled) return;
        attempts += 1;
        if (attempts < 3) {
          retryTimer = setTimeout(() => void notifyTeacher(), attempts * 1500);
          return;
        }
        sessionJoinNotificationBookingRef.current = null;
        console.warn('تعذر إرسال إشعار انضمام الطالب:', error);
      }
    };

    void notifyTeacher();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [bookingId, lifecycle.teacherId, rtc.connectionState, shouldJoin]);
  const handleWhiteboardAction = useCallback((action: WhiteboardAction) => {
    if (!whiteboardCanDraw) return;
    appendWhiteboardAction(action);
    setWhiteboardVisible(true);
    whiteboardActionQueueRef.current?.enqueue(action);
  }, [appendWhiteboardAction, whiteboardCanDraw]);

  useEffect(() => {
    if (rtc.dataChannelState !== 'open' || !shouldJoin) return;
    // The desktop teacher is the authoritative timer source. Requesting a
    // snapshot also covers a student that joined after the teacher's initial
    // timer-sync broadcast.
    rtc.sendDataMessage({ type: 'timer-request' });
  }, [rtc.dataChannelState, rtc.sendDataMessage, shouldJoin]);

  const [ending, setEnding] = useState(false);
  const [confirmEndVisible, setConfirmEndVisible] = useState(false);
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);
  const closeRoom = useCallback(async () => {
    void rtc.stop();
    if (isSessionCallActive) {
      isActiveRef.current = false;
      void endCall().catch(() => undefined);
    }
    if (isCurrentCall) clearCall();
    router.replace('/(tabs)/bookings');
  }, [clearCall, endCall, isCurrentCall, isSessionCallActive, rtc.stop]);

  useEffect(() => {
    sessionEndHandlerRef.current = (payload: unknown) => {
      void (async () => {
        const currentUserId = profile?.id;
        const current = await refreshLifecycle().catch(() => null);
        if (!current || !currentUserId) return;
        const peerUserId = current.studentId === currentUserId
          ? current.teacherId
          : current.teacherId === currentUserId
            ? current.studentId
            : null;
        if (!isSessionEndBroadcastFromPeer(payload, currentUserId, peerUserId)) return;

        const confirmed = await waitForSessionEndConfirmation(
          () => refreshLifecycle(),
          isSessionEnded,
          { timeoutMs: 3_000, pollIntervalMs: 250 },
        );
        if (!confirmed) {
          setLifecycleError('وصل طلب إنهاء الحصة، لكن المنصة لم تؤكد انتهاءها. بقيت الجلسة مفتوحة؛ أعد المحاولة.');
          return;
        }
        await closeRoom();
      })();
    };
  }, [closeRoom, profile?.id, refreshLifecycle]);

  useEffect(() => {
    const client = supabase;
    if (!bookingId || !client) return undefined;
    sessionStatusChannelReadyRef.current = false;
    const channel = client
      .channel(`session-status-${bookingId}`)
      .on('broadcast', { event: 'session-end' }, ({ payload }: { payload?: unknown }) => {
        sessionEndHandlerRef.current(payload);
      });
    sessionStatusChannelRef.current = channel;
    try {
      channel.subscribe((status: string) => {
        sessionStatusChannelReadyRef.current = status === 'SUBSCRIBED';
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          console.warn('تعذر الاشتراك في قناة إنهاء الجلسة:', status);
        }
      });
    } catch (error) {
      console.warn('تعذر تهيئة قناة إنهاء الجلسة:', error);
    }
    return () => {
      sessionStatusChannelReadyRef.current = false;
      if (sessionStatusChannelRef.current === channel) sessionStatusChannelRef.current = null;
      void client.removeChannel(channel);
    };
  }, [bookingId]);

  const waitForSessionStatusChannel = useCallback(async () => {
    const deadline = Date.now() + 1_500;
    while (!sessionStatusChannelReadyRef.current && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return sessionStatusChannelReadyRef.current;
  }, []);

  const sendSessionEndBroadcast = useCallback(async (elapsed: number) => {
    const channel = sessionStatusChannelRef.current;
    const payload = createSessionEndBroadcast(profile?.id, elapsed);
    if (!channel || !payload || !(await waitForSessionStatusChannel())) return false;
    try {
      return await channel.send({
        type: 'broadcast',
        event: 'session-end',
        payload,
      }) === 'ok';
    } catch {
      return false;
    }
  }, [profile?.id, waitForSessionStatusChannel]);

  useEffect(() => {
    isActiveRef.current = isSessionCallActive;
  }, [isSessionCallActive]);

  useEffect(() => {
    isCurrentCallRef.current = isCurrentCall;
  }, [isCurrentCall]);

  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      void closeRoom();
      return true;
    });
    return () => subscription.remove();
  }, [closeRoom]);

  useEffect(() => {
    return () => {
      void rtc.stop();
      // Only end the call when the user actually left the room; an automatic
      // redirect (terminal booking) must not kill a call they just accepted.
      if (isActiveRef.current && !autoRedirectedRef.current) void endCall().catch(() => undefined);
      if (isCurrentCallRef.current && !autoRedirectedRef.current) clearCall();
    };
  }, [clearCall, endCall, rtc.stop]);

  useEffect(() => {
    const client = supabase;
    if (!bookingId || !client) return;
    setLifecycleError(null);
    void refreshLifecycle().catch((error: unknown) => {
      setLifecycleError(error instanceof Error ? error.message : 'تعذر تسجيل نهاية الجلسة.');
    });
    // Use a fresh topic for every effect subscription. React Strict Mode can
    // mount the screen twice before Supabase finishes removing the previous
    // channel, and reusing the topic makes postgres_changes throw synchronously.
    const channel = client
      .channel(`session-lifecycle-${bookingId}-${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sessions', filter: `booking_id=eq.${bookingId}` }, () => {
        void refreshLifecycle();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings', filter: `id=eq.${bookingId}` }, () => {
        void refreshLifecycle();
      });
    try {
      channel.subscribe((status: string) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          // Polling below remains the fallback when Realtime is unavailable.
          console.warn('تعذر الاشتراك الفوري في دورة حياة الجلسة:', status);
        }
      });
    } catch (error) {
      console.warn('تعذر تهيئة تحديثات دورة حياة الجلسة:', error);
    }
    return () => {
      void client.removeChannel(channel);
    };
  }, [bookingId, refreshLifecycle]);

  useFocusEffect(
    useCallback(() => {
      void refreshLifecycle().catch(() => undefined);
    }, [refreshLifecycle]),
  );

  // Realtime is the fast path, but a mobile connection can miss a channel
  // event while the app is backgrounded or reconnecting. Poll the authoritative
  // booking/session state while this room is open so teacher start/end changes
  // appear without requiring the student to leave and reopen the screen.
  useEffect(() => {
    if (!bookingId) return;
    const interval = setInterval(() => {
      void refreshLifecycle().catch(() => undefined);
    }, 5_000);
    return () => clearInterval(interval);
  }, [bookingId, refreshLifecycle]);

  // Liveness heartbeat for the server-side sweeper: if both clients die without
  // ending the session, the server closes it from the last heartbeat and bills
  // exactly up to the last sign of life. Beats every 30s while this room is
  // open; the RPC no-ops when there is no open session yet.
  useEffect(() => {
    if (!bookingId || !supabase) return;
    const client = supabase;
    const beat = () => {
      void (client.rpc as any)('heartbeat_session', { p_booking_id: bookingId }).then(() => undefined, () => undefined);
    };
    beat();
    const interval = setInterval(beat, 30_000);
    return () => clearInterval(interval);
  }, [bookingId, supabase]);

  const finishCall = async () => {
    if (ending) return;
    setEnding(true);
    setLifecycleError(null);
    try {
      if (!bookingId || !supabase) throw new Error('تعذر التحقق من حالة الحصة.');
      if (!profile?.id) throw new Error('تعذر التحقق من هوية صاحب طلب الإنهاء.');
      let endError: unknown = null;
      try {
        const rpcResult = await withTimeout(
          supabase.rpc("end_live_session" as any, { p_booking_id: bookingId } as any),
          10_000,
          'استغرق تسجيل نهاية الحصة وقتاً طويلاً. تحقق من الاتصال ثم أعد المحاولة.',
        );
        endError = rpcResult.error;
      } catch (timeoutError) {
        const latestLifecycle = await refreshLifecycle().catch(() => null);
        if (!latestLifecycle || !isSessionEnded(latestLifecycle)) throw timeoutError;
      }
      if (endError) {
        const nowIso = new Date().toISOString();
        await Promise.allSettled([
          supabase.from("sessions" as any).update({ ended_at: nowIso }).or(`booking_id.eq.${bookingId},id.eq.${bookingId}`),
          supabase.from("bookings" as any).update({ session_status: "ended", status: "completed", updated_at: nowIso }).eq("id", bookingId),
        ]);
      }

      // Persist first so the other participant is covered even when offline;
      // the two live channels are best-effort notifications, not completion gates.
      rtc.sendDataMessage({
        type: 'session-end',
        elapsed: elapsedSeconds,
        userId: profile.id,
      });
      void sendSessionEndBroadcast(elapsedSeconds)
        .then((sent) => {
          if (!sent) console.warn('تم إنهاء الحصة في قاعدة البيانات؛ تعذر إرسال إشارة Realtime.');
        })
        .catch(() => {
          console.warn('تم إنهاء الحصة في قاعدة البيانات؛ تعذر إرسال إشارة Realtime.');
        });

      void queryClient.invalidateQueries({ queryKey: getListMySessionsQueryKey({ view: 'upcoming' }) });
      void queryClient.invalidateQueries({ queryKey: getListMySessionsQueryKey({ view: 'past' }) });
      void queryClient.invalidateQueries({ queryKey: getListBookingRequestsQueryKey({ view: 'mine' }) });
      void queryClient.invalidateQueries({ queryKey: getListBookingRequestsQueryKey({ view: 'incoming' }) });
      setJoinRequested(false);
      setConfirmEndVisible(false);
      await closeRoom();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'تعذر إنهاء الحصة للطرفين.';
      setLifecycleError(message);
    } finally {
      setEnding(false);
    }
  };

  const toggleRaiseHand = () => {
    const nextRaised = !handRaised;
    setHandRaised(nextRaised);
    rtc.sendDataMessage({
      type: 'hand-raise',
      event: 'hand-raise',
      raised: nextRaised,
      userId: profile?.id,
      timestamp: Date.now(),
    });
  };

  const renderFullscreenButton = (fullscreen = false) => (
    <Pressable
      testID={fullscreen ? 'close-session-fullscreen' : 'open-session-fullscreen'}
      onPress={() => setIsFullscreen(!fullscreen)}
      hitSlop={8}
      style={({ pressed }) => [
        styles.fullscreenButton,
        fullscreen && { top: Math.max(12, insets.top + 8), left: Math.max(12, insets.left + 8) },
        { backgroundColor: colors.primary + 'E6' },
        isStudent && !fullscreen && styles.fullscreenButtonB,
        pressed && styles.pressed,
      ]}
    >
      <Icon name={fullscreen ? 'minimize-2' : isStudent ? 'maximize' : 'maximize-2'} size={isStudent && !fullscreen ? 15 : 17} color={colors.primaryForeground} />
    </Pressable>
  );

  const renderSessionTimer = (fullscreen = false) => (
    <Text style={[styles.elapsedText, { color: fullscreen ? colors.primaryForeground : colors.mutedForeground }]}>
      {timerSyncReceived && timerPeerReady ? `الوقت المنقضي ${formatElapsed(elapsedSeconds)}` : 'بانتظار اتصال الطرفين'}
    </Text>
  );

  const renderBalance = (fullscreen = false) => {
    const balance = studentDashboardQuery.data?.balance;
    const valueColor = fullscreen ? colors.primaryForeground : colors.mutedForeground;
    return (
      <View style={styles.balanceStat}>
        <Text style={[styles.balanceText, { color: valueColor }]}>
          {balance ? `رصيد الباقة ${balance.remainingMinutes} د` : studentDashboardQuery.isLoading ? 'جارٍ تحميل الرصيد…' : 'الرصيد غير متاح'}
        </Text>
        {balance ? <Text style={[styles.balanceSubtext, { color: valueColor }]}>{balance.sessionsRemaining} جلسة متبقية</Text> : null}
      </View>
    );
  };

  const renderSessionStats = (fullscreen = false) => (
    <View style={[styles.statsStrip, { backgroundColor: fullscreen ? colors.card : colors.muted, borderColor: colors.border, marginBottom: fullscreen ? 0 : 9 }]}>
      <View style={styles.statItem}>
        <Text style={[styles.statValue, { color: colors.foreground }]}>{timerSyncReceived && timerPeerReady ? formatElapsed(elapsedSeconds) : '—'}</Text>
        <Text style={[styles.statLabel, { color: colors.teal }]}>الوقت المنقضي</Text>
      </View>
      <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
      <View style={styles.statItem}>
        {renderBalance(fullscreen)}
      </View>
    </View>
  );

  return (
    <Screen contentStyle={isStudent ? { backgroundColor: B_BG, paddingBottom: 32, paddingHorizontal: 16, flexGrow: 1 } : undefined}>
      {isStudent ? (
        <View style={styles.slimHeader}>
          <Pressable
            testID="back-button"
            onPress={() => { if (router.canGoBack()) { void closeRoom(); } else { router.replace('/(tabs)' as never); } }}
            hitSlop={8}
            style={({ pressed }) => [styles.slimBack, pressed && styles.pressed]}
          >
            <Icon name="chevron-right" size={18} color={B_NAVY} />
          </Pressable>
          <View style={[styles.brandCardB, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={styles.brandTileB}>
              <Image source={BRAND_ICON} style={styles.brandTileLogoB} resizeMode="contain" tintColor="#FFFFFF" />
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={styles.brandNameB}>أجيال المعرفة</Text>
              <Text style={styles.brandTaglineB}>نتعلم اليوم، نصنع الغد</Text>
            </View>
          </View>
        </View>
      ) : (
        <Header onBack={() => { void closeRoom(); }} avatarText={profile?.displayName?.slice(0, 1)} eyebrow="غرفة الجلسة" title="جلسة مباشرة" onAvatar={() => router.push('/profile')} />
      )}
      {isStudent ? (
        <LinearGradient
          colors={['#0B78AD', '#025A9C', '#01418A']}
          locations={[0, 0.5, 1]}
          start={{ x: 0.2, y: 0 }}
          end={{ x: 0.8, y: 1 }}
          style={styles.heroB}
        >
          <LinearGradient
            pointerEvents="none"
            colors={['rgba(46,158,121,0.55)', 'rgba(17,126,156,0.25)', 'rgba(10,76,143,0)']}
            locations={[0, 0.45, 1]}
            start={{ x: 0.9, y: 0 }}
            end={{ x: 0.2, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.heroBRow}>
            <View style={styles.heroBIcon}>
              <Image source={BRAND_ICON} style={styles.heroBLogo} resizeMode="contain" tintColor="#FFFFFF" />
            </View>
            <View style={styles.heroBCopy}>
              <Text style={styles.heroBTitle}>{rtc.connectionState === 'connected' ? 'الجلسة جارية الآن' : canStudentJoin ? 'المعلم بدأ الجلسة' : 'بانتظار بدء المعلم'}</Text>
              {rtc.connectionState === 'connected' ? null : (
                <Text style={styles.heroBBody}>{isSessionCallActive ? `أنت متصل مع ${call?.callerName ?? 'المعلم'}` : canStudentJoin ? 'اضغط على الانضمام للدخول إلى غرفة الشرح.' : session ? `${session.subject} · ${session.duration}` : 'ستظهر تفاصيل الجلسة هنا عند فتحها.'}</Text>
              )}
            </View>
            <PulseDot />
          </View>
        </LinearGradient>
      ) : (
        <View style={[styles.hero, { backgroundColor: colors.primary }]}>
          <View style={[styles.heroIcon, { backgroundColor: colors.tealSoft }]}>
            <Icon name={rtc.connectionState === 'connected' || isSessionCallActive ? 'phone' : 'video'} size={26} color={colors.teal} />
          </View>
          <Text style={[styles.heroTitle, { color: colors.primaryForeground }]}>{rtc.connectionState === 'connected' ? 'الجلسة جارية الآن' : 'الجلسة تبدأ من الكمبيوتر'}</Text>
          <Text style={[styles.heroBody, { color: colors.tint }]}>{rtc.connectionState === 'connected' ? 'الصوت متصل بالطرف الآخر عبر Agora.' : 'لا يمكن بدء جلسة المعلم من الهاتف أو الجهاز اللوحي.'}</Text>
        </View>
      )}

      {isStudent && shouldJoin ? null : (
        <View style={[styles.roomCard, { backgroundColor: colors.card, borderColor: colors.border }, isStudent && styles.roomCardB]}>
          {isStudent ? (
            <PulseDot color={lifecycle.sessionStatus === 'in_progress' ? B_GREEN : B_MUTED} />
          ) : (
            <View style={[styles.statusDot, { backgroundColor: rtc.connectionState === 'connected' ? colors.teal : lifecycle.sessionStatus === 'in_progress' ? colors.accent : colors.mutedForeground }]} />
          )}
          <View style={styles.roomCopy}>
            <Text style={[styles.roomTitle, { color: colors.foreground }, isStudent && styles.roomTitleB]}>{rtc.connectionState === 'connected' ? 'الاتصال الصوتي متصل' : session?.title ?? 'جلسة أجيال المعرفة'}</Text>
            <Text style={[styles.roomBody, { color: colors.mutedForeground }, isStudent && styles.roomBodyB]}>{isStudent ? (session ? `${session.subject} · ${session.duration}` : 'تم قبول الجلسة ويمكنك العودة إليها من الحجوزات.') : rtc.connectionState === 'connected' ? 'تم إنشاء اتصال Agora آمن.' : lifecycle.sessionStatus === 'in_progress' ? 'بدأ المعلم الجلسة من الكمبيوتر.' : session ? `${session.date} · ${session.time}` : 'تم قبول الجلسة ويمكنك العودة إليها من الحجوزات.'}</Text>
          </View>
        </View>
      )}



      {shouldJoin ? (
        <View style={[styles.mediaCard, { backgroundColor: colors.card, borderColor: colors.border }, isStudent && styles.mediaCardB]}>
          {isStudent ? (
            <View style={styles.connRowB}>
              <PulseDot color={rtc.connectionState === 'connected' ? B_GREEN : rtc.connectionState === 'failed' ? B_RED : B_AMBER} />
              <Text style={styles.connTitleB}>{rtc.connectionState === 'connected' ? 'الاتصال الصوتي متصل' : rtc.connectionState === 'failed' ? 'تعذر الاتصال. تحقق من الشبكة وحاول مرة أخرى.' : 'جارٍ الاتصال بالطرف الآخر…'}</Text>
            </View>
          ) : null}
           {!isStudent ? renderSessionStats() : null}
          <View style={[styles.mediaStage, { backgroundColor: colors.primary }, isStudent && styles.mediaStageB]}>
            {isStudent ? (
              <LinearGradient pointerEvents="none" colors={['#0E2A5C', '#123B7A']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
            ) : null}
            <SessionVideo
              agoraRemoteUid={rtc.agoraRemoteUid}
              agoraSurfaceView={rtc.agoraSurfaceView}
              agoraWebRemoteAudioTrack={rtc.agoraWebRemoteAudioTrack}
              agoraWebRemoteVideoTrack={rtc.agoraWebRemoteVideoTrack}
              agoraWebAudioBlocked={rtc.agoraWebAudioBlocked}
              onResumeAgoraAudio={() => void rtc.resumeAgoraAudio()}
              label="بانتظار عرض المعلم"
              height={isStudent ? B_STAGE_H : 360}
              fit="contain"
              scale={displayScale}
            />
            {whiteboardVisible ? (
              <View style={[styles.whiteboardOverlay, { backgroundColor: colors.background }]}>
                <SessionWhiteboard
                  actions={whiteboardActions}
                  height={isStudent ? B_STAGE_H : 360}
                  canDraw={whiteboardCanDraw}
                  onAction={handleWhiteboardAction}
                />
                <View style={[styles.whiteboardOverlayLabel, { backgroundColor: colors.primary + 'E6' }]}>
                  <Icon name="edit-3" size={14} color={colors.tint} />
                  <Text style={[styles.mediaStageLabelText, { color: colors.primaryForeground }]}>{whiteboardCanDraw ? 'يمكنك الكتابة' : 'سبورة المعلم'}</Text>
                </View>
              </View>
            ) : null}
            <View style={[styles.mediaStageLabel, { backgroundColor: colors.primary + 'E6' }, isStudent && styles.mediaStageLabelB]}>
              {isStudent ? null : <Icon name="monitor" size={14} color={colors.tint} />}
              <Text style={[styles.mediaStageLabelText, { color: colors.primaryForeground }, isStudent && styles.mediaStageLabelTextB]}>عرض المعلم والسبورة</Text>
            </View>
            {renderFullscreenButton()}
          </View>
           <View style={[styles.mediaToolbar, { borderBottomColor: colors.border }, isStudent && styles.mediaToolbarB]}>
            <View style={styles.zoomControls}>
              <Pressable testID="zoom-out-session" disabled={displayScale <= 1} onPress={() => setDisplayScale((value) => Math.max(1, Number((value - 0.25).toFixed(2))))} style={[styles.iconControl, { borderColor: colors.border, backgroundColor: colors.muted, opacity: displayScale <= 1 ? 0.45 : 1 }, isStudent && styles.iconControlB]}>
                <Icon name="minus" size={16} color={colors.foreground} />
              </Pressable>
              <Text style={[styles.zoomValue, { color: colors.mutedForeground }, isStudent && styles.zoomValueB]}>{Math.round(displayScale * 100)}%</Text>
              <Pressable testID="zoom-in-session" disabled={displayScale >= 2} onPress={() => setDisplayScale((value) => Math.min(2, Number((value + 0.25).toFixed(2))))} style={[styles.iconControl, { borderColor: colors.border, backgroundColor: colors.muted, opacity: displayScale >= 2 ? 0.45 : 1 }, isStudent && styles.iconControlB]}>
                <Icon name="plus" size={16} color={colors.foreground} />
              </Pressable>
              {displayScale > 1 || isStudent ? (
                <Pressable testID="zoom-reset-session" onPress={() => setDisplayScale(1)} style={[styles.resetZoom, { borderColor: colors.border }, isStudent && styles.resetZoomB]}>
                  <Text style={[styles.resetZoomText, { color: isStudent ? B_NAVY : colors.primary }, isStudent && { fontSize: 11 }]}>إعادة</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
          {!isStudent ? (
          <View style={[styles.sessionControlBar, { backgroundColor: colors.muted }]}>
            <Pressable testID="toggle-session-mute" onPress={rtc.toggleMute} style={[styles.sessionControl, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Icon name={rtc.muted ? 'mic-off' : 'mic'} size={17} color={rtc.muted ? colors.destructive : colors.teal} />
              <Text style={[styles.sessionControlText, { color: colors.foreground }]}>{rtc.muted ? 'إلغاء الكتم' : 'كتم الصوت'}</Text>
            </Pressable>
            {Platform.OS !== 'web' ? (
              <Pressable
                testID="toggle-session-speaker"
                accessibilityRole="button"
                accessibilityLabel={rtc.speakerEnabled ? 'التبديل إلى سماعة الهاتف' : 'تشغيل مكبر الصوت'}
                onPress={() => void rtc.toggleSpeaker()}
                style={[styles.sessionControl, { backgroundColor: rtc.speakerEnabled ? colors.tealSoft : colors.card, borderColor: rtc.speakerEnabled ? colors.teal : colors.border }]}
              >
                <Icon name={rtc.speakerEnabled ? 'volume-2' : 'volume-1'} size={17} color={rtc.speakerEnabled ? colors.teal : colors.foreground} />
                <Text style={[styles.sessionControlText, { color: colors.foreground }]}>{rtc.speakerEnabled ? 'مكبر الصوت' : 'سماعة الهاتف'}</Text>
              </Pressable>
            ) : null}
            <Pressable testID="toggle-raise-hand" onPress={toggleRaiseHand} style={[styles.sessionControl, { backgroundColor: handRaised ? colors.goldSoft : colors.card, borderColor: handRaised ? colors.accent : colors.border }]}>
              <Icon name="flag" size={17} color={handRaised ? colors.accentForeground : colors.primary} />
              <Text style={[styles.sessionControlText, { color: handRaised ? colors.accentForeground : colors.foreground }]}>{handRaised ? 'تم رفع اليد' : 'رفع اليد'}</Text>
            </Pressable>
            <Pressable testID="leave-live-session" disabled={ending} onPress={() => setConfirmEndVisible(true)} style={[styles.sessionControl, styles.endControl, { backgroundColor: colors.destructive, borderColor: colors.destructive, opacity: ending ? 0.65 : 1 }]}>
              <Icon name="phone-off" size={17} color={colors.destructiveForeground} />
              <Text style={[styles.sessionControlText, { color: colors.destructiveForeground }]}>{ending ? 'جارٍ الإنهاء' : sessionExitCopy.action}</Text>
            </Pressable>
          </View>
          ) : null}
        </View>
      ) : null}

      {shouldJoin && isStudent ? (
        <>
          <View style={styles.statsRowB}>
            <View style={[styles.statCardB, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[styles.statValueB, { color: B_NAVY }]}>{timerSyncReceived && timerPeerReady ? formatElapsed(elapsedSeconds) : '—'}</Text>
              <Text style={[styles.statLabelB, { color: B_MUTED }]}>الوقت المنقضي</Text>
            </View>
            <View style={[styles.statCardB, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[styles.statValueB, { color: B_TEAL }]}>{studentDashboardQuery.data?.balance ? `${studentDashboardQuery.data.balance.remainingMinutes} د` : '—'}</Text>
              <Text style={[styles.statLabelB, { color: B_MUTED }]}>رصيد الباقة</Text>
            </View>
            <View style={[styles.statCardB, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[styles.statValueB, { color: B_NAVY }]}>{studentDashboardQuery.data?.balance ? studentDashboardQuery.data.balance.sessionsRemaining : '—'}</Text>
              <Text style={[styles.statLabelB, { color: B_MUTED }]}>جلسة متبقية</Text>
            </View>
          </View>
          <View style={[styles.controlsCardB, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={styles.controlSlotB}>
              <Pressable testID="toggle-session-mute" onPress={rtc.toggleMute} style={({ pressed }) => [styles.roundB, { backgroundColor: rtc.muted ? B_AMBER_SOFT : B_BLUE_SOFT }, pressed && styles.pressed]}>
                <Icon name={rtc.muted ? 'mic-off' : 'mic'} size={26} color={rtc.muted ? B_AMBER : B_NAVY} />
              </Pressable>
              <Text style={[styles.roundLabelB, { color: B_NAVY }]}>{rtc.muted ? 'إلغاء الكتم' : 'كتم الصوت'}</Text>
            </View>
            {Platform.OS !== 'web' ? (
              <View style={styles.controlSlotB}>
                <Pressable
                  testID="toggle-session-speaker"
                  accessibilityRole="button"
                  accessibilityLabel={rtc.speakerEnabled ? 'التبديل إلى سماعة الهاتف' : 'تشغيل مكبر الصوت'}
                  onPress={() => void rtc.toggleSpeaker()}
                  style={({ pressed }) => [styles.roundB, { backgroundColor: rtc.speakerEnabled ? colors.tealSoft : B_BLUE_SOFT }, pressed && styles.pressed]}
                >
                  <Icon name={rtc.speakerEnabled ? 'volume-2' : 'volume-1'} size={26} color={rtc.speakerEnabled ? colors.teal : B_NAVY} />
                </Pressable>
                <Text style={[styles.roundLabelB, { color: B_NAVY }]}>{rtc.speakerEnabled ? 'مكبر الصوت' : 'سماعة الهاتف'}</Text>
              </View>
            ) : null}
            <View style={styles.controlSlotB}>
              <Pressable testID="toggle-raise-hand" onPress={toggleRaiseHand} style={({ pressed }) => [styles.roundB, { backgroundColor: B_AMBER_SOFT }, pressed && styles.pressed]}>
                <MaterialCommunityIcons name="hand-back-right-outline" size={28} color={B_AMBER} />
              </Pressable>
              <Text style={[styles.roundLabelB, { color: B_NAVY }]}>{handRaised ? 'تم رفع اليد' : 'رفع اليد'}</Text>
            </View>
            <View style={styles.controlSlotB}>
              <Pressable testID="leave-live-session" disabled={ending} onPress={() => setConfirmEndVisible(true)} style={({ pressed }) => [styles.roundB, { backgroundColor: B_RED, opacity: ending ? 0.65 : 1 }, pressed && styles.pressed]}>
                <Icon name="phone-off" size={26} color="#FFFFFF" />
              </Pressable>
              <Text style={[styles.roundLabelB, { color: B_NAVY }]}>{ending ? 'جارٍ الإنهاء' : sessionExitCopy.action}</Text>
            </View>
          </View>
        </>
      ) : null}

      <Modal visible={isFullscreen && shouldJoin} animationType="fade" presentationStyle="fullScreen" onRequestClose={() => setIsFullscreen(false)}>
        <View style={[styles.fullscreenRoot, { backgroundColor: colors.primary }]}>
          <View style={styles.fullscreenStage}>
            <SessionVideo
              agoraRemoteUid={rtc.agoraRemoteUid}
              agoraSurfaceView={rtc.agoraSurfaceView}
              agoraWebRemoteAudioTrack={rtc.agoraWebRemoteAudioTrack}
              agoraWebRemoteVideoTrack={rtc.agoraWebRemoteVideoTrack}
              agoraWebAudioBlocked={rtc.agoraWebAudioBlocked}
              onResumeAgoraAudio={() => void rtc.resumeAgoraAudio()}
              label="بانتظار عرض المعلم"
              fit="cover"
              scale={displayScale}
              fill
            />
            {whiteboardVisible ? (
              <View style={[styles.whiteboardOverlay, { backgroundColor: colors.background }]}>
                <SessionWhiteboard
                  actions={whiteboardActions}
                  fill
                  canDraw={whiteboardCanDraw}
                  onAction={handleWhiteboardAction}
                />
                <View style={[styles.whiteboardOverlayLabel, { backgroundColor: colors.primary + 'E6' }]}>
                  <Icon name="edit-3" size={14} color={colors.tint} />
                  <Text style={[styles.mediaStageLabelText, { color: colors.primaryForeground }]}>{whiteboardCanDraw ? 'يمكنك الكتابة' : 'سبورة المعلم'}</Text>
                </View>
              </View>
            ) : null}
          </View>
          <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
            {!whiteboardVisible ? (
              <Pressable
                testID="toggle-fullscreen-session-controls"
                accessibilityRole="button"
                accessibilityLabel={fullscreenControlsVisible ? 'إخفاء أزرار المكالمة' : 'إظهار أزرار المكالمة'}
                accessibilityState={{ expanded: fullscreenControlsVisible }}
                onPress={() => setFullscreenControlsVisible((visible) => !visible)}
                style={[StyleSheet.absoluteFill, styles.fullscreenControlsTapArea]}
              />
            ) : null}
            {fullscreenControlsVisible ? renderFullscreenButton(true) : null}
            {fullscreenControlsVisible ? <View
              pointerEvents="none"
              style={[
                styles.fullscreenTimer,
                {
                  backgroundColor: colors.card + 'F2',
                  borderColor: colors.border,
                  bottom: Math.max(12, insets.bottom + 14),
                  right: Math.max(12, insets.right + 14),
                },
              ]}
            >
              <Text style={[styles.fullscreenTimerValue, { color: colors.foreground }]}>{timerSyncReceived && timerPeerReady ? formatElapsed(elapsedSeconds) : '—'}</Text>
              <Text style={[styles.fullscreenTimerLabel, { color: colors.teal }]}>الوقت المنقضي</Text>
            </View> : null}
            {fullscreenControlsVisible ? <View
              style={[
                styles.fullscreenZoomDock,
                {
                  backgroundColor: colors.card + 'F2',
                  borderColor: colors.border,
                  bottom: Math.max(12, insets.bottom + 14),
                  left: Math.max(12, insets.left + 14),
                },
              ]}
            >
              <View style={styles.zoomControls}>
              <Pressable testID="fullscreen-zoom-out-session" disabled={displayScale <= 1} onPress={() => setDisplayScale((value) => Math.max(1, Number((value - 0.25).toFixed(2))))} style={[styles.iconControl, { borderColor: colors.border, backgroundColor: colors.muted, opacity: displayScale <= 1 ? 0.45 : 1 }, isStudent && styles.iconControlB]}>
                <Icon name="minus" size={16} color={colors.foreground} />
              </Pressable>
              <Text style={[styles.zoomValue, { color: colors.mutedForeground }, isStudent && styles.zoomValueB]}>{Math.round(displayScale * 100)}%</Text>
              <Pressable testID="fullscreen-zoom-in-session" disabled={displayScale >= 2} onPress={() => setDisplayScale((value) => Math.min(2, Number((value + 0.25).toFixed(2))))} style={[styles.iconControl, { borderColor: colors.border, backgroundColor: colors.muted, opacity: displayScale >= 2 ? 0.45 : 1 }, isStudent && styles.iconControlB]}>
                <Icon name="plus" size={16} color={colors.foreground} />
              </Pressable>
              </View>
            </View> : null}
            {fullscreenControlsVisible ? (
              <View
                style={[
                  styles.fullscreenCallControls,
                  {
                    backgroundColor: colors.card + 'F2',
                    borderColor: colors.border,
                    bottom: Math.max(74, insets.bottom + 64),
                    left: fullscreenControlsSideInset,
                    right: fullscreenControlsSideInset,
                  },
                ]}
              >
                <Pressable
                  testID="fullscreen-toggle-session-mute"
                  accessibilityRole="button"
                  accessibilityLabel={rtc.muted ? 'إلغاء كتم الميكروفون' : 'كتم الميكروفون'}
                  onPress={rtc.toggleMute}
                  style={[styles.fullscreenControl, { borderColor: colors.border }]}
                >
                  <Icon name={rtc.muted ? 'mic-off' : 'mic'} size={18} color={rtc.muted ? colors.destructive : colors.teal} />
                  <Text style={[styles.fullscreenControlText, { color: colors.foreground }]}>{rtc.muted ? 'فتح الصوت' : 'كتم'}</Text>
                </Pressable>
                {Platform.OS !== 'web' ? (
                  <Pressable
                    testID="fullscreen-toggle-session-speaker"
                    accessibilityRole="button"
                    accessibilityLabel={rtc.speakerEnabled ? 'التبديل إلى سماعة الهاتف' : 'تشغيل مكبر الصوت'}
                    onPress={() => void rtc.toggleSpeaker()}
                    style={[styles.fullscreenControl, { borderColor: colors.border }]}
                  >
                    <Icon name={rtc.speakerEnabled ? 'volume-2' : 'volume-1'} size={18} color={rtc.speakerEnabled ? colors.teal : colors.foreground} />
                    <Text style={[styles.fullscreenControlText, { color: colors.foreground }]}>{rtc.speakerEnabled ? 'المكبر' : 'السماعة'}</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  testID="fullscreen-leave-session"
                  accessibilityRole="button"
                  accessibilityLabel={sessionExitCopy.action}
                  disabled={ending}
                  onPress={() => setConfirmEndVisible(true)}
                  style={[styles.fullscreenControl, { borderColor: colors.destructive, opacity: ending ? 0.65 : 1 }]}
                >
                  <Icon name="phone-off" size={18} color={colors.destructive} />
                  <Text style={[styles.fullscreenControlText, { color: colors.destructive }]}>{ending ? 'جارٍ الإنهاء' : sessionExitCopy.action}</Text>
                </Pressable>
                <Pressable
                  testID="close-fullscreen-session"
                  accessibilityRole="button"
                  accessibilityLabel="إغلاق العرض بملء الشاشة"
                  onPress={() => setIsFullscreen(false)}
                  style={[styles.fullscreenControl, { borderColor: colors.border }]}
                >
                  <Icon name="x" size={18} color={colors.foreground} />
                  <Text style={[styles.fullscreenControlText, { color: colors.foreground }]}>إغلاق</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        </View>
      </Modal>

      {role === 'teacher' ? (
        <View style={[styles.infoCard, { backgroundColor: colors.muted, borderColor: colors.border }]}>
          <Icon name="monitor" size={17} color={colors.teal} />
          <Text style={[styles.infoText, { color: colors.mutedForeground }]}>بدء جلسة المعلم وإدارتها يتم من الكمبيوتر فقط، كما في منصة أجيال المعرفة.</Text>
        </View>
      ) : canStudentJoin && !shouldJoin ? (
        <>
        {isStudent ? <View style={styles.flexSpacer} /> : null}
        <Pressable testID="join-live-session" onPress={() => setJoinRequested(true)} style={({ pressed }) => [styles.primaryButton, { backgroundColor: isStudent ? B_GREEN : colors.teal }, isStudent && styles.primaryButtonB, pressed && styles.pressed]}>
          {isStudent ? null : <Icon name="video" size={18} color={colors.primaryForeground} />}
          <Text style={[styles.primaryButtonText, { color: colors.primaryForeground }, isStudent && styles.primaryButtonTextB]}>الانضمام إلى الجلسة</Text>
        </Pressable>
        </>
      ) : shouldJoin ? (
        <>
          {!isStudent ? (
          <View style={[styles.connectionCard, { backgroundColor: colors.muted, borderColor: colors.border }]}>
            <View style={[styles.connectionDot, { backgroundColor: rtc.connectionState === 'connected' ? colors.teal : rtc.connectionState === 'failed' ? colors.destructive : colors.accent }]} />
            <Text style={[styles.infoText, { color: colors.mutedForeground }]}>{rtc.connectionState === 'connected' ? `الصوت متصل ويمكن بدء الشرح.${rtc.dataChannelState === 'open' ? ' قناة مزامنة الجلسة جاهزة.' : ''}` : rtc.connectionState === 'failed' ? 'تعذر الاتصال. تحقق من الشبكة وحاول مرة أخرى.' : 'جارٍ الاتصال بالطرف الآخر…'}</Text>
          </View>
          ) : null}
          {bookingId ? (
             <SessionCollaboration
              bookingId={bookingId}
              userId={profile?.id}
              sendDataMessage={rtc.sendDataMessage}
              dataChannelState={rtc.dataChannelState}
              variant={isStudent ? 'b' : undefined}
            />
          ) : null}
        </>
      ) : isCurrentCall && (call?.status === 'ended' || call?.status === 'declined') ? (
        <Pressable onPress={closeRoom} style={({ pressed }) => [styles.primaryButton, { backgroundColor: colors.primary }, pressed && styles.pressed]}>
          <Text style={[styles.primaryButtonText, { color: colors.primaryForeground }]}>العودة للحجوزات</Text>
        </Pressable>
      ) : (
        <View style={[styles.infoCard, { backgroundColor: isStudent ? colors.card : colors.muted, borderColor: colors.border }, isStudent && styles.waitCardB]}>
          {isStudent ? <View style={styles.waitIconB}><Icon name="info" size={18} color={B_NAVY} /></View> : <Icon name="info" size={17} color={colors.teal} />}
          <Text style={[styles.infoText, { color: colors.mutedForeground }, isStudent && { fontSize: 12, lineHeight: 20, textAlign: 'right' }]}>{lifecycle.endedAt ? 'انتهت هذه الجلسة.' : 'سيظهر زر الانضمام بعد أن يبدأ المعلم الجلسة من الكمبيوتر.'}</Text>
        </View>
      )}
      {rtc.mediaWarning ? (
        <View style={[styles.infoCard, { backgroundColor: colors.goldSoft, borderColor: colors.accent }]}>
          <Icon name="info" size={17} color={colors.accent} />
          <Text style={[styles.infoText, { color: colors.foreground }]}>{rtc.mediaWarning}</Text>
        </View>
      ) : null}
      {lifecycleError || rtc.error ? (
        <View style={[styles.errorCard, { backgroundColor: colors.destructive + '14', borderColor: colors.destructive }]}>
          <Icon name="alert-circle" size={17} color={colors.destructive} />
          <Text style={[styles.infoText, { color: colors.destructive }]}>{lifecycleError ?? rtc.error}</Text>
        </View>
      ) : null}
      <Modal
        visible={confirmEndVisible}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!ending) setConfirmEndVisible(false); }}
      >
        <View style={styles.confirmOverlay}>
          <View style={[styles.confirmCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.confirmTitle, { color: colors.foreground }]}>{sessionExitCopy.title}</Text>
            <Text style={[styles.confirmBody, { color: colors.mutedForeground }]}>
              {sessionExitCopy.body}
            </Text>
            {ending ? (
              <Text style={[styles.confirmBody, { color: colors.teal }]}>جارٍ انتظار تأكيد المنصة…</Text>
            ) : null}
            {lifecycleError ? (
              <Text testID="end-session-error" style={[styles.confirmBody, { color: colors.destructive }]}>
                {lifecycleError}
              </Text>
            ) : null}
            <View style={styles.confirmActions}>
              <Pressable
                testID="cancel-end-session"
                disabled={ending}
                onPress={() => setConfirmEndVisible(false)}
                style={[styles.confirmButton, { backgroundColor: colors.muted, opacity: ending ? 0.6 : 1 }]}
              >
                <Text style={[styles.confirmButtonText, { color: colors.foreground }]}>لا، متابعة الحصة</Text>
              </Pressable>
              <Pressable
                testID="confirm-end-session"
                disabled={ending}
                onPress={() => { void finishCall(); }}
                style={[styles.confirmButton, { backgroundColor: colors.destructive, opacity: ending ? 0.6 : 1 }]}
              >
                <Text style={[styles.confirmButtonText, { color: colors.destructiveForeground }]}>
                  {ending ? 'جارٍ الإنهاء…' : 'نعم، إنهاء الحصة'}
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
  confirmOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.48)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  confirmCard: { width: '100%', maxWidth: 420, borderWidth: 1, borderRadius: 20, padding: 22, gap: 14 },
  confirmTitle: { fontSize: 19, fontFamily: 'Inter_700Bold', textAlign: 'right', writingDirection: 'rtl' },
  confirmBody: { fontSize: 14, fontFamily: 'Inter_400Regular', lineHeight: 22, textAlign: 'right', writingDirection: 'rtl' },
  confirmActions: { flexDirection: 'row-reverse', gap: 10, marginTop: 4 },
  confirmButton: { flex: 1, minHeight: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  confirmButtonText: { fontSize: 13, fontFamily: 'Inter_700Bold', textAlign: 'center', writingDirection: 'rtl' },
  hero: { borderRadius: 24, padding: 20, alignItems: 'flex-end', minHeight: 180, justifyContent: 'center', marginBottom: 16 },
  heroIcon: { width: 58, height: 58, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginBottom: 17 },
  heroTitle: { fontSize: 22, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  heroBody: { fontSize: 12, fontFamily: 'Inter_400Regular', marginTop: 7, writingDirection: 'rtl', textAlign: 'right' },
  roomCard: { borderRadius: 18, borderWidth: 1, padding: 16, flexDirection: 'row-reverse', alignItems: 'center', gap: 12, marginBottom: 14 },
  statusDot: { width: 12, height: 12, borderRadius: 6 },
  roomCopy: { flex: 1, alignItems: 'flex-end' },
  roomTitle: { fontSize: 15, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  roomBody: { fontSize: 11, fontFamily: 'Inter_400Regular', marginTop: 5, writingDirection: 'rtl', textAlign: 'right' },
  primaryButton: { minHeight: 52, borderRadius: 15, justifyContent: 'center', alignItems: 'center', flexDirection: 'row', gap: 8, marginTop: 6 },
  primaryButtonText: { fontSize: 13, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  infoCard: { borderRadius: 15, borderWidth: 1, padding: 15, flexDirection: 'row-reverse', alignItems: 'flex-start', gap: 9 },
  errorCard: { borderRadius: 15, borderWidth: 1, padding: 15, flexDirection: 'row-reverse', alignItems: 'flex-start', gap: 9, marginTop: 12 },
  connectionCard: { borderRadius: 15, borderWidth: 1, padding: 11, flexDirection: 'row-reverse', alignItems: 'center', gap: 9, marginTop: 6 },
  connectionDot: { width: 9, height: 9, borderRadius: 5 },
  muteButton: { width: 36, height: 36, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  mediaCard: { borderRadius: 18, borderWidth: 1, padding: 10, marginBottom: 10, position: 'relative' },
  mediaStage: { height: 360, borderRadius: 15, overflow: 'hidden', position: 'relative', justifyContent: 'center' },
  mediaStageLabel: { position: 'absolute', top: 10, right: 10, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 6, flexDirection: 'row-reverse', alignItems: 'center', gap: 6 },
  mediaStageLabelText: { fontSize: 10, fontFamily: 'Inter_600SemiBold', writingDirection: 'rtl' },
  mediaToolbar: { minHeight: 48, borderBottomWidth: 1, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  statsStrip: { minHeight: 54, borderWidth: 1, borderRadius: 12, paddingHorizontal: 8, marginBottom: 9, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-around' },
  statItem: { flex: 1, alignItems: 'center', justifyContent: 'center', minWidth: 0 },
  statValue: { fontSize: 15, lineHeight: 21, fontFamily: 'Inter_700Bold', writingDirection: 'rtl', textAlign: 'center' },
  statLabel: { fontSize: 11, lineHeight: 16, marginTop: 2, fontFamily: 'Inter_600SemiBold', writingDirection: 'rtl', textAlign: 'center' },
  statDivider: { width: 1, height: 27 },
  zoomControls: { flexDirection: 'row-reverse', alignItems: 'center', gap: 10 },
  iconControl: { width: 32, height: 32, borderRadius: 9, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  zoomValue: { minWidth: 38, textAlign: 'center', fontSize: 10, fontFamily: 'Inter_600SemiBold' },
  resetZoom: { borderWidth: 1, borderRadius: 9, paddingHorizontal: 8, paddingVertical: 7 },
  resetZoomText: { fontSize: 10, fontFamily: 'Inter_600SemiBold', writingDirection: 'rtl' },
  sessionControlBar: { borderRadius: 13, padding: 7, marginTop: 9, flexDirection: 'row-reverse', gap: 6 },
  sessionControl: { flex: 1, minHeight: 44, borderRadius: 11, borderWidth: 1, alignItems: 'center', justifyContent: 'center', gap: 3 },
  endControl: { minWidth: 72 },
  sessionControlText: { fontSize: 10, fontFamily: 'Inter_600SemiBold', writingDirection: 'rtl' },
  elapsedText: { flex: 1, alignSelf: 'center', textAlign: 'right', writingDirection: 'rtl', fontSize: 10, fontFamily: 'Inter_600SemiBold' },
  balanceStat: { alignItems: 'center', justifyContent: 'center' },
  balanceText: { textAlign: 'center', writingDirection: 'rtl', fontSize: 12, lineHeight: 18, fontFamily: 'Inter_700Bold' },
  balanceSubtext: { textAlign: 'center', writingDirection: 'rtl', fontSize: 10, lineHeight: 15, marginTop: 2, fontFamily: 'Inter_600SemiBold' },
  fullscreenButton: { position: 'absolute', left: 10, top: 10, width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', zIndex: 2 },
  fullscreenRoot: { flex: 1 },
  fullscreenStage: { width: '100%', flex: 1, minHeight: 0, justifyContent: 'center', overflow: 'hidden', backgroundColor: '#112D4E' },
  fullscreenTimer: { position: 'absolute', minWidth: 108, borderRadius: 14, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 8, alignItems: 'center', shadowColor: '#000000', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 5, zIndex: 2 },
  fullscreenTimerValue: { fontSize: 17, lineHeight: 21, fontFamily: 'Inter_700Bold', fontVariant: ['tabular-nums'] },
  fullscreenTimerLabel: { fontSize: 10, lineHeight: 15, marginTop: 1, fontFamily: 'Inter_600SemiBold', writingDirection: 'rtl' },
  fullscreenZoomDock: { position: 'absolute', borderRadius: 14, borderWidth: 1, padding: 5, shadowColor: '#000000', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 5, zIndex: 2 },
  fullscreenControlsTapArea: { zIndex: 1 },
  fullscreenCallControls: { position: 'absolute', maxWidth: 960, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'center', gap: 5, borderRadius: 15, borderWidth: 1, padding: 6, shadowColor: '#000000', shadowOpacity: 0.2, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 6, zIndex: 3 },
  fullscreenControl: { flex: 1, minHeight: 48, borderWidth: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center', gap: 3 },
  fullscreenControlText: { fontSize: 10, fontFamily: 'Inter_600SemiBold', writingDirection: 'rtl' },
  whiteboardOverlay: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, zIndex: 1, justifyContent: 'center' },
  whiteboardOverlayLabel: { position: 'absolute', top: 10, right: 10, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 6, flexDirection: 'row-reverse', alignItems: 'center', gap: 6 },
  infoText: { flex: 1, textAlign: 'right', writingDirection: 'rtl', fontSize: 11, lineHeight: 19, fontFamily: 'Inter_400Regular' },
  pressed: { opacity: 0.72 },
  slimHeader: { flexDirection: 'row-reverse', alignItems: 'center', gap: 8, marginBottom: 12 },
  slimBack: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E4E9EF', alignItems: 'center', justifyContent: 'center' },
  flexSpacer: { flexGrow: 1, minHeight: 24 },
  brandCardB: { flex: 1, borderRadius: 16, borderWidth: 1, paddingVertical: 7, paddingHorizontal: 12, flexDirection: 'row-reverse', alignItems: 'center', gap: 10 },
  brandTileB: { width: 34, height: 34, borderRadius: 11, backgroundColor: B_NAVY, alignItems: 'center', justifyContent: 'center' },
  brandTileLogoB: { width: 20, height: 20 },
  brandNameB: { fontSize: 14, fontFamily: 'Inter_700Bold', color: B_NAVY, writingDirection: 'rtl' },
  brandTaglineB: { fontSize: 10, fontFamily: 'Inter_400Regular', color: B_MUTED, writingDirection: 'rtl' },
  heroB: { borderRadius: 22, paddingHorizontal: 18, paddingVertical: 16, marginBottom: 12, overflow: 'hidden' },
  heroBRow: { flexDirection: 'row-reverse', alignItems: 'center', gap: 12 },
  heroBIcon: { width: 56, height: 56, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  heroBLogo: { width: 34, height: 34 },
  heroBCopy: { flex: 1, alignItems: 'flex-end' },
  heroBTitle: { fontSize: 19, fontFamily: 'Inter_700Bold', color: '#FFFFFF', writingDirection: 'rtl', textAlign: 'right' },
  heroBBody: { fontSize: 12, fontFamily: 'Inter_400Regular', color: 'rgba(255,255,255,0.85)', marginTop: 3, writingDirection: 'rtl', textAlign: 'right' },
  resetZoomB: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3, marginStart: 4 },
  mediaStageLabelB: { top: 10, right: 10, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: 'rgba(0,0,0,0.35)' },
  mediaStageLabelTextB: { fontSize: 11, fontFamily: 'Inter_500Medium' },
  fullscreenButtonB: { width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(0,0,0,0.4)' },
  iconControlB: { width: 28, height: 28, borderRadius: 14, backgroundColor: 'transparent' },
  zoomValueB: { minWidth: 44, fontSize: 12, fontFamily: 'Inter_400Regular', color: B_NAVY },
  waitIconB: { width: 36, height: 36, borderRadius: 12, backgroundColor: B_BLUE_SOFT, alignItems: 'center', justifyContent: 'center' },
  waitCardB: { borderRadius: 18, paddingVertical: 12, paddingHorizontal: 14, alignItems: 'center', gap: 10, marginTop: 0 },
  roomCardB: { paddingVertical: 12, paddingHorizontal: 14 },
  roomTitleB: { fontSize: 14, color: B_NAVY },
  roomBodyB: { fontSize: 12, color: B_MUTED, marginTop: 2 },
  connRowB: { flexDirection: 'row-reverse', alignItems: 'center', gap: 8, marginBottom: 8, paddingHorizontal: 2 },
  connTitleB: { fontSize: 13, fontFamily: 'Inter_700Bold', color: B_NAVY, writingDirection: 'rtl' },
  mediaCardB: { marginBottom: 10, padding: 11 },
  mediaStageB: { height: B_STAGE_H, borderRadius: 14 },
  mediaToolbarB: { borderBottomWidth: 0, justifyContent: 'center', paddingVertical: 8 },
  statsRowB: { flexDirection: 'row-reverse', gap: 8, marginBottom: 10 },
  statCardB: { flex: 1, borderRadius: 14, borderWidth: 1, paddingVertical: 8, alignItems: 'center' },
  statValueB: { fontSize: 15, fontFamily: 'Inter_700Bold' },
  statLabelB: { fontSize: 10, fontFamily: 'Inter_400Regular', marginTop: 2, writingDirection: 'rtl' },
  controlsCardB: { borderRadius: 18, borderWidth: 1, paddingVertical: 12, paddingHorizontal: 6, flexDirection: 'row-reverse', justifyContent: 'space-around', marginBottom: 4 },
  controlSlotB: { width: 88, alignItems: 'center' },
  roundB: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  roundLabelB: { fontSize: 12, fontFamily: 'Inter_500Medium', marginTop: 6, writingDirection: 'rtl', textAlign: 'center' },
  primaryButtonB: { borderRadius: 18, minHeight: 64 },
  primaryButtonTextB: { fontSize: 17 },
});