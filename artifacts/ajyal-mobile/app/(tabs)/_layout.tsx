import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { Tabs } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/build/react-navigation/bottom-tabs';
import { useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import { getReadChatMessageIds, subscribeToChatReadState } from '@/lib/localChatReadState';
import { useTabBarHidden } from '@/lib/tabBarVisibility';
import { bookingMessageRealtimeFilterGroups } from '@/lib/chatMessageHistory';

const UNREAD_BOOKING_ID_BATCH_SIZE = 30;

type BrandIconName = keyof typeof MaterialCommunityIcons.glyphMap;

// Open on Home. Without this the first declared tab (profile) is the default route.
export const unstable_settings = { initialRouteName: 'index' };

export default function TabLayout() {
  const { t } = useAppPreferences();
  return (
    <Tabs
      tabBar={(props) => <AjyalTabBar {...props} />}
      screenOptions={{
        headerShown: false,
      }}
    >
      <Tabs.Screen
        name="profile"
        options={{
          title: t('حسابي', 'Profile'),
        }}
      />
      <Tabs.Screen name="messages" options={{ title: t('الرسائل', 'Messages') }} />
      <Tabs.Screen name="index" options={{ title: t('الرئيسية', 'Home') }} />
      <Tabs.Screen name="bookings" options={{ title: t('الحجوزات', 'Bookings') }} />
      <Tabs.Screen name="more" options={{ title: t('المزيد', 'More') }} />
      <Tabs.Screen name="assignments" options={{ href: null }} />
      <Tabs.Screen name="notifications" options={{ href: null }} />
    </Tabs>
  );
}

const visibleTabs: Array<{ name: string; label: string; icon: BrandIconName; center?: boolean }> = [
  { name: 'profile', label: 'حسابي', icon: 'account-circle-outline' },
  { name: 'messages', label: 'الرسائل', icon: 'message-text-outline' },
  { name: 'index', label: 'الرئيسية', icon: 'home-variant', center: true },
  { name: 'bookings', label: 'الحجوزات', icon: 'calendar-month-outline' },
  { name: 'more', label: 'المزيد', icon: 'view-grid-outline' },
];

function AjyalTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const colors = useColors();
  const { isDark, t, direction, formatNumber } = useAppPreferences();
  const insets = useSafeAreaInsets();
  const isIOS = Platform.OS === 'ios';
  const isWeb = Platform.OS === 'web';
  const unreadMessages = useUnreadMessageCount();
  const tabBarHidden = useTabBarHidden();
  const routes = visibleTabs
    .map((tab) => ({ tab, route: state.routes.find((item) => item.name === tab.name) }))
    .filter((item): item is { tab: (typeof visibleTabs)[number]; route: (typeof state.routes)[number] } => Boolean(item.route));

  if (tabBarHidden) return null;

  return (
    <View
      style={[
        styles.tabBar,
        {
          height: isWeb ? 84 : 76 + insets.bottom,
          paddingBottom: isWeb ? 34 : insets.bottom,
          borderTopColor: colors.border,
          backgroundColor: isIOS ? 'transparent' : colors.card,
        },
      ]}
    >
      {isIOS ? <BlurView pointerEvents="none" intensity={100} tint={isDark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} /> : null}
      <View style={[styles.tabRow, { flexDirection: direction === 'rtl' ? 'row-reverse' : 'row', zIndex: 1 }]}>
        {routes.map(({ tab, route }) => {
          const focused = state.index === state.routes.findIndex((item) => item.key === route.key);
          const color = focused ? colors.teal : colors.mutedForeground;
          const onPress = () => {
            const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!focused && !event.defaultPrevented) navigation.navigate(route.name as never);
          };
           const accessibilityLabel = descriptors[route.key]?.options.tabBarAccessibilityLabel ?? t(tab.label, ({
             'حسابي': 'Profile',
             'الرسائل': 'Messages',
             'الرئيسية': 'Home',
             'الحجوزات': 'Bookings',
             'المزيد': 'More',
           } as Record<string, string>)[tab.label] ?? tab.label);
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={accessibilityLabel}
              accessibilityState={focused ? { selected: true } : {}}
              onPress={onPress}
              style={({ pressed }) => [styles.tabItem, tab.center && styles.centerTabItem, pressed && styles.pressed]}
            >
              {tab.center ? (
                <View style={[styles.centerTabCircle, { backgroundColor: colors.primary, borderColor: colors.background }]}>
                  <MaterialCommunityIcons name={tab.icon} size={27} color={colors.primaryForeground} />
                </View>
              ) : (
                <View style={[styles.iconWrap, { backgroundColor: focused ? colors.tealSoft : 'transparent' }]}>
                  <MaterialCommunityIcons name={tab.icon} size={22} color={color} />
                  {tab.name === 'messages' && unreadMessages > 0 ? (
                    <View style={[styles.unreadBadge, { backgroundColor: colors.accent, borderColor: colors.card }]}>
                       <Text style={[styles.unreadBadgeText, { color: colors.primary }]}>{unreadMessages > 9 ? `${formatNumber(9)}+` : formatNumber(unreadMessages)}</Text>
                    </View>
                  ) : null}
                </View>
              )}
              <Text style={[styles.tabLabel, { color, writingDirection: direction }]}>{t(tab.label, ({
                'حسابي': 'Profile',
                'الرسائل': 'Messages',
                'الرئيسية': 'Home',
                'الحجوزات': 'Bookings',
                'المزيد': 'More',
              } as Record<string, string>)[tab.label] ?? tab.label)}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function useUnreadMessageCount() {
  const { user } = useAuth();
  const userId = user?.id;
  const queryClient = useQueryClient();
  const [count, setCount] = useState(0);
  const [bookingState, setBookingState] = useState<{ userId: string | null; ids: string[] }>({ userId: null, ids: [] });
  const requestRef = useRef(0);
  const unreadMessageIdsRef = useRef<Set<string>>(new Set());
  const realtimeUnreadMessageIdsRef = useRef<Set<string>>(new Set());
  const bookingIds = bookingState.userId === userId ? bookingState.ids : [];
  const bookingIdsKey = bookingIds.join(',');

  const loadCore = useCallback(async () => {
    const requestId = ++requestRef.current;
    if (!supabase || !userId) {
      setCount(0);
      setBookingState({ userId: null, ids: [] });
      unreadMessageIdsRef.current.clear();
      realtimeUnreadMessageIdsRef.current.clear();
      return;
    }
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('MESSAGES_BADGE_TIMEOUT')), 12_000);
      });
      const loadData = (async () => {
        const bookingsResult = await supabase
          .from('bookings')
          .select('id')
          .or(`student_id.eq.${userId},teacher_id.eq.${userId}`);
        if (bookingsResult.error) throw bookingsResult.error;
        if (!bookingsResult.data?.length) {
          return {
            bookingIds: [] as string[],
            unreadIds: [] as string[],
            readIds: new Set<string>(),
          };
        }

        const bookingIds = bookingsResult.data.map((row) => String(row.id));
        // Batch the in-list: one long URL (many booking ids) exceeds the
        // reverse proxy header buffer and comes back as a 502.
        const bookingIdBatches: string[][] = [];
        for (let index = 0; index < bookingIds.length; index += UNREAD_BOOKING_ID_BATCH_SIZE) {
          bookingIdBatches.push(bookingIds.slice(index, index + UNREAD_BOOKING_ID_BATCH_SIZE));
        }
        const client = supabase;
        const [readMessageIds, ...batchResults] = await Promise.all([
          getReadChatMessageIds(userId),
          ...bookingIdBatches.map((batch) =>
            client
              .from('chat_messages')
              .select('id,sender_id')
              .in('booking_id', batch)
              .neq('sender_id', userId),
          ),
        ]);
        const failedBatch = batchResults.find((result) => result.error);
        if (failedBatch?.error) throw failedBatch.error;
        const messagesResult = { data: batchResults.flatMap((result) => result.data ?? []) };
        return {
          bookingIds,
          unreadIds: (messagesResult.data ?? [])
            .map((message) => String(message.id))
            .filter((messageId) => !readMessageIds.has(messageId)),
          readIds: readMessageIds,
        };
      })();
      const result = await Promise.race([loadData, timeout]);
      if (requestId === requestRef.current) {
        setBookingState((current) => (
          current.userId === userId
          && current.ids.length === result.bookingIds.length
          && current.ids.every((id, index) => id === result.bookingIds[index])
            ? current
            : { userId, ids: result.bookingIds }
        ));
        const nextUnreadIds = new Set(result.unreadIds);
        realtimeUnreadMessageIdsRef.current.forEach((id) => {
          if (!result.readIds.has(id)) nextUnreadIds.add(id);
        });
        realtimeUnreadMessageIdsRef.current.clear();
        unreadMessageIdsRef.current = nextUnreadIds;
        setCount(nextUnreadIds.size);
        queryClient.setQueryData(['student-unread-chat-count', userId], nextUnreadIds.size);
      }
    } catch (error) {
      if (requestId !== requestRef.current) return;
      console.warn(
        '[messages badge] load failed:',
        error instanceof Error ? error.message : error,
      );
      setCount(0);
      queryClient.setQueryData(['student-unread-chat-count', userId], 0);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }, [queryClient, userId]);

  // Coalesce triggers: realtime bursts, read-state changes and foregrounding
  // often arrive together, and each one used to start its own full bookings +
  // chat_messages reload (the serialized request bursts behind the badge).
  const loadInFlightRef = useRef(false);
  const loadPendingRef = useRef(false);
  const loadDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const load = useCallback(async () => {
    if (loadInFlightRef.current) {
      loadPendingRef.current = true;
      return;
    }
    loadInFlightRef.current = true;
    try {
      do {
        loadPendingRef.current = false;
        await loadCore();
      } while (loadPendingRef.current);
    } finally {
      loadInFlightRef.current = false;
    }
  }, [loadCore]);
  const scheduleLoad = useCallback(() => {
    if (loadDebounceRef.current) clearTimeout(loadDebounceRef.current);
    loadDebounceRef.current = setTimeout(() => {
      loadDebounceRef.current = null;
      void load();
    }, 750);
  }, [load]);
  useEffect(() => () => {
    if (loadDebounceRef.current) clearTimeout(loadDebounceRef.current);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const client = supabase;
    if (!client || !userId) return undefined;
    const channelName = `mobile-unread-messages-${userId}-${Date.now()}`;
    // Chunked channels with a hard cap (see bookingMessageRealtimeFilterGroups):
    // one filter per booking id would not scale to thousands of bookings.
    const chatChannels = bookingMessageRealtimeFilterGroups(bookingIds).map((bookingIdGroup, groupIndex) => {
      const chatChannel = client.channel(`${channelName}-chat-${groupIndex}`);
      for (const bookingId of bookingIdGroup) {
        chatChannel.on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'chat_messages',
          filter: `booking_id=eq.${bookingId}`,
        }, (payload) => {
        if (payload.eventType !== 'INSERT') {
          scheduleLoad();
          return;
        }
        const message = payload.new as { id?: unknown; sender_id?: unknown };
        const messageId = message.id === undefined || message.id === null ? '' : String(message.id);
        if (!messageId || String(message.sender_id) === userId) return;
        void getReadChatMessageIds(userId).then((readIds) => {
          if (readIds.has(messageId) || unreadMessageIdsRef.current.has(messageId)) return;
          realtimeUnreadMessageIdsRef.current.add(messageId);
          unreadMessageIdsRef.current.add(messageId);
          setCount((current) => {
            const next = current + 1;
            queryClient.setQueryData(['student-unread-chat-count', userId], next);
            return next;
          });
        });
        });
      }
      chatChannel.subscribe();
      return chatChannel;
    });
    const bookingsChannel = client
      .channel(`${channelName}-bookings`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'bookings',
        filter: `student_id=eq.${userId}`,
      }, () => scheduleLoad())
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'bookings',
        filter: `teacher_id=eq.${userId}`,
      }, () => scheduleLoad())
      .subscribe();
    return () => {
      for (const chatChannel of chatChannels) void client.removeChannel(chatChannel);
      void client.removeChannel(bookingsChannel);
    };
  }, [bookingIdsKey, scheduleLoad, queryClient, userId]);

  useEffect(() => {
    if (!userId) return undefined;
    const unsubscribeReadState = subscribeToChatReadState((changedUserId) => {
      if (changedUserId === userId) scheduleLoad();
    });
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void load();
    });
    return () => {
      unsubscribeReadState();
      appStateSubscription.remove();
    };
  }, [load, scheduleLoad, userId]);

  return count;
}

const styles = StyleSheet.create({
  tabBar: { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopWidth: 1, borderTopLeftRadius: 24, borderTopRightRadius: 24, elevation: 8, overflow: 'visible', shadowColor: '#082A50', shadowOpacity: 0.1, shadowRadius: 15, shadowOffset: { width: 0, height: -5 } },
  tabRow: { flex: 1, flexDirection: 'row-reverse', alignItems: 'stretch', justifyContent: 'space-around', paddingHorizontal: 12 },
  tabItem: { flex: 1, height: '100%', minHeight: 70, alignItems: 'center', justifyContent: 'center', gap: 3, position: 'relative', paddingTop: 7 },
  centerTabItem: { justifyContent: 'flex-start', paddingTop: 0, marginTop: -14, gap: 4 },
  iconWrap: { width: 42, height: 35, borderRadius: 13, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  centerTabCircle: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', borderWidth: 5, shadowColor: '#082A50', shadowOpacity: 0.22, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 7 },
  tabLabel: { fontSize: 10, lineHeight: 15, fontFamily: 'Inter_600SemiBold', textAlign: 'center', includeFontPadding: false },
  unreadBadge: { minWidth: 17, height: 17, borderRadius: 9, borderWidth: 2, alignItems: 'center', justifyContent: 'center', position: 'absolute', top: -6, right: -9, zIndex: 20, elevation: 20 },
  unreadBadgeText: { fontSize: 8, lineHeight: 11, fontFamily: 'Inter_700Bold' },
  pressed: { opacity: 0.72 },
});
