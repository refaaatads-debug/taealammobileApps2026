import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import * as ImagePicker from 'expo-image-picker';
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import { useColors } from '@/hooks/useColors';
import { canUseFullScreenIntent, isIgnoringBatteryOptimizations, openFullScreenIntentSettings } from '../modules/ajyal-device-settings/src';

type PermissionState = 'granted' | 'askable' | 'blocked' | 'unknown';
type RowState = PermissionState | 'settings' | 'loading' | 'failed';

const MESSAGE_CHANNEL = 'message-notifications-v2';
const SESSION_CHANNEL = 'session-notifications-v2';
const APP_PACKAGE = Constants.expoConfig?.android?.package ?? 'com.ajyalalmaerifa.app';

async function openAppSettings(): Promise<void> {
  await Linking.openSettings().catch(() => undefined);
}

// The app's own notifications screen (no searching through system lists).
async function openNotificationSettings(): Promise<void> {
  try {
    await Linking.sendIntent('android.settings.APP_NOTIFICATION_SETTINGS', [
      { key: 'android.provider.extra.APP_PACKAGE', value: APP_PACKAGE },
    ]);
  } catch {
    await openAppSettings();
  }
}

// The message channel's own settings screen, falling back to the app page.
async function openChannelSettings(): Promise<void> {
  try {
    await Linking.sendIntent('android.settings.CHANNEL_NOTIFICATION_SETTINGS', [
      { key: 'android.provider.extra.APP_PACKAGE', value: APP_PACKAGE },
      { key: 'android.provider.extra.CHANNEL_ID', value: MESSAGE_CHANNEL },
    ]);
  } catch {
    await openAppSettings();
  }
}

export default function PermissionsOnboarding() {
  const colors = useColors();
  const { t, direction } = useAppPreferences();
  const rtl = direction === 'rtl';
  const [notificationsState, setNotificationsState] = useState<PermissionState>('unknown');
  const [micState, setMicState] = useState<PermissionState>('unknown');
  const [filesState, setFilesState] = useState<PermissionState>('unknown');
  const [channelsOk, setChannelsOk] = useState<boolean | null>(null);
  const [deviceState, setDeviceState] = useState<'loading' | 'ok' | 'failed'>('loading');
  const [testState, setTestState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');

  const refresh = useCallback(async () => {
    try {
      const current = await Notifications.getPermissionsAsync();
      setNotificationsState(current.granted ? 'granted' : current.canAskAgain === false ? 'blocked' : 'askable');
    } catch {
      // Keep the row usable if the status cannot be read.
    }
    try {
      const mic = await getRecordingPermissionsAsync();
      setMicState(mic.granted ? 'granted' : mic.canAskAgain === false ? 'blocked' : 'askable');
    } catch {
      // Keep the row usable if the status cannot be read.
    }
    try {
      const files = await ImagePicker.getMediaLibraryPermissionsAsync();
      setFilesState(files.granted ? 'granted' : files.canAskAgain === false ? 'blocked' : 'askable');
    } catch {
      // Keep the row usable if the status cannot be read.
    }
    try {
      const channels = await Notifications.getNotificationChannelsAsync();
      const list = channels ?? [];
      const usable = list.filter((channel) =>
        (channel.id === MESSAGE_CHANNEL || channel.id === SESSION_CHANNEL)
        && channel.importance >= Notifications.AndroidImportance.DEFAULT,
      );
      setChannelsOk(usable.length === 2);
    } catch {
      setChannelsOk(null);
    }
  }, []);

  const refreshDevice = useCallback(async () => {
    if (Platform.OS === 'web') {
      setDeviceState('failed');
      return;
    }
    setDeviceState('loading');
    try {
      const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
      await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
      setDeviceState('ok');
    } catch {
      setDeviceState('failed');
    }
  }, []);

  useEffect(() => {
    void refresh();
    void refreshDevice();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refresh();
        void refreshDevice();
      }
    });
    return () => subscription.remove();
  }, [refresh, refreshDevice]);

  const askNotifications = useCallback(async () => {
    try {
      const result = await Notifications.requestPermissionsAsync();
      setNotificationsState(result.granted ? 'granted' : result.canAskAgain === false ? 'blocked' : 'askable');
      if (!result.granted && result.canAskAgain === false) await openNotificationSettings();
    } catch {
      await openNotificationSettings();
    }
  }, []);

  const askMic = useCallback(async () => {
    try {
      const result = await requestRecordingPermissionsAsync();
      setMicState(result.granted ? 'granted' : result.canAskAgain === false ? 'blocked' : 'askable');
      if (!result.granted && result.canAskAgain === false) await openAppSettings();
    } catch {
      await openAppSettings();
    }
  }, []);

  const askFiles = useCallback(async () => {
    try {
      const result = await ImagePicker.requestMediaLibraryPermissionsAsync();
      setFilesState(result.granted ? 'granted' : result.canAskAgain === false ? 'blocked' : 'askable');
      if (!result.granted && result.canAskAgain === false) await openAppSettings();
    } catch {
      await openAppSettings();
    }
  }, []);

  const sendTestNotification = useCallback(async () => {
    if (testState === 'sending') return;
    setTestState('sending');
    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: t('إشعار تجريبي', 'Test notification'),
          body: t('ده إشعار تجريبي من تطبيق أجيال المعرفة. لو وصلك، الإشعارات شغالة.', 'This is a test notification from Ajyal Al Maerifa. If you see it, notifications work.'),
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
          seconds: 2,
          channelId: 'default',
        },
      });
      setTestState('sent');
    } catch {
      setTestState('failed');
    }
  }, [testState, t]);

  type Row = {
    key: string;
    icon: keyof typeof Feather.glyphMap;
    title: string;
    detail?: string;
    state: RowState;
    actionLabel?: string;
    onPress?: () => void;
  };

  const rows: Row[] = [
    {
      key: 'notifications',
      icon: 'bell',
      title: t('الإشعارات', 'Notifications'),
      state: notificationsState,
      onPress: () => {
        if (notificationsState === 'blocked') void openNotificationSettings();
        else void askNotifications();
      },
    },
    {
      key: 'mic',
      icon: 'mic',
      title: t('الميكروفون', 'Microphone'),
      state: micState,
      onPress: () => {
        if (micState === 'blocked') void openAppSettings();
        else void askMic();
      },
    },
    {
      key: 'channels',
      icon: 'message-circle',
      title: t('إشعارات الرسائل والطلبات', 'Message and request notifications'),
      state: channelsOk === null ? 'loading' : channelsOk ? 'granted' : 'settings',
      onPress: () => void openChannelSettings(),
    },
    {
      key: 'device',
      icon: 'smartphone',
      title: t('تسجيل جهازك', 'Device registration'),
      detail: deviceState === 'ok' ? 'Firebase (FCM)' : undefined,
      state: deviceState === 'loading' ? 'loading' : deviceState === 'ok' ? 'granted' : 'failed',
      actionLabel: t('إعادة المحاولة', 'Retry'),
      onPress: () => void refreshDevice(),
    },
    {
      key: 'calls',
      icon: 'phone-incoming',
      title: t('ظهور المكالمات على الشاشة', 'Calls on your screen'),
      state: canUseFullScreenIntent() === true ? 'granted' : 'settings',
      // The native module opens the app's own full-screen-intent screen
      // directly; the app details page is the fallback.
      onPress: () => {
        if (!openFullScreenIntentSettings()) {
          void openAppSettings();
        }
      },
    },
    {
      key: 'battery',
      icon: 'battery-charging',
      title: t('البطارية بلا قيود', 'Unrestricted battery'),
      state: isIgnoringBatteryOptimizations() === true ? 'granted' : 'settings',
      // Play policy bars the direct battery-exemption dialog for apps that can
      // use FCM (we do), so the app's own details page is the deepest link.
      onPress: () => void openAppSettings(),
    },
    {
      key: 'background',
      icon: 'refresh-cw',
      title: t('العمل في الخلفية', 'Background work'),
      state: 'settings',
      onPress: () => void openAppSettings(),
    },
    {
      key: 'autostart',
      icon: 'zap',
      title: t('التشغيل التلقائي', 'Auto start'),
      state: 'settings',
      onPress: () => void openAppSettings(),
    },
    {
      key: 'files',
      icon: 'folder',
      title: t('الملفات والوسائط', 'Files and media'),
      state: filesState,
      onPress: () => {
        if (filesState === 'blocked') void openAppSettings();
        else void askFiles();
      },
    },
  ];

  // Device registration is a diagnostics row: it only appears while checking
  // or when registration failed (with retry). A healthy registration stays
  // invisible per his call.
  const visibleRows = rows.filter((row) => row.key !== 'device' || row.state !== 'granted');

  const renderState = (row: Row) => {
    if (row.state === 'granted') {
      return (
        <View style={[styles.stateOk, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
          <Text style={[styles.stateOkText, { color: colors.teal }]}>{t('سليم', 'OK')}</Text>
          <Feather name="check-circle" size={20} color={colors.teal} />
        </View>
      );
    }
    if (row.state === 'loading') {
      return <Text style={[styles.stateLoading, { color: colors.mutedForeground }]}>{t('جارٍ الفحص...', 'Checking...')}</Text>;
    }
    const label = row.actionLabel ?? (row.state === 'askable'
      ? t('سماح', 'Allow')
      : t('فتح الإعدادات', 'Open settings'));
    return (
      <Pressable
        accessibilityRole="button"
        onPress={row.onPress}
        style={[styles.stateButton, { backgroundColor: colors.primary }]}
      >
        <Text style={[styles.stateButtonText, { color: colors.primaryForeground }]}>{label}</Text>
      </Pressable>
    );
  };

  return (
    <View style={styles.root}>
      <Text style={[styles.heading, { color: colors.foreground, writingDirection: direction }]}>
        {t('حالة الأذونات على جهازك', 'Permission status on your device')}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        {visibleRows.map((row, index) => (
          <View
            key={row.key}
            style={[
              styles.row,
              { flexDirection: rtl ? 'row-reverse' : 'row' },
              index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
            ]}
          >
            <View style={[styles.rowMain, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
              <View style={[styles.iconWrap, { backgroundColor: row.state === 'granted' ? colors.tealSoft : colors.navySoft }]}>
                <Feather name={row.state === 'granted' ? 'check-circle' : row.icon} size={18} color={row.state === 'granted' ? colors.teal : colors.primary} />
              </View>
              <View style={styles.rowCopy}>
                <Text style={[styles.rowTitle, { color: colors.foreground, writingDirection: direction }]}>{row.title}</Text>
                {row.detail ? (
                  <Text style={[styles.rowDetail, { color: colors.mutedForeground, writingDirection: direction }]}>{row.detail}</Text>
                ) : null}
              </View>
            </View>
            {renderState(row)}
          </View>
        ))}
      </View>
      <Text style={[styles.footnote, { color: colors.mutedForeground, writingDirection: direction }]}>
        {t(
          'أندرويد لا يسمح للتطبيق بقراءة حالة ظهور المكالمات أو البطارية أو العمل في الخلفية أو التشغيل التلقائي أو الملفات، لذلك تفتح هذه الصفوف الإعدادات مباشرة.',
          'Android does not let apps read the call-screen, battery, background, auto-start or files states, so those rows open settings directly.',
        )}
      </Text>
      <Pressable
        accessibilityRole="button"
        disabled={testState === 'sending'}
        onPress={() => void sendTestNotification()}
        style={[styles.testButton, { backgroundColor: colors.primary, opacity: testState === 'sending' ? 0.7 : 1 }]}
      >
        <Text style={[styles.testButtonText, { color: colors.primaryForeground }]}>
          {testState === 'sending' ? t('جارٍ الإرسال...', 'Sending...') : t('أرسل إشعار تجريبي الآن', 'Send a test notification now')}
        </Text>
      </Pressable>
      {testState === 'sent' ? (
        <Text style={[styles.testResult, { color: colors.teal, writingDirection: direction }]}>{t('اترسل. المفروض يظهر خلال ثانيتين.', 'Sent. It should appear within two seconds.')}</Text>
      ) : null}
      {testState === 'failed' ? (
        <Text style={[styles.testResult, { color: colors.destructive, writingDirection: direction }]}>{t('تعذر إرسال الإشعار التجريبي. راجع إذن الإشعارات بالأعلى.', 'Could not send the test notification. Check the notification permission above.')}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 14 },
  heading: { fontSize: 18, fontFamily: 'Inter_700Bold', textAlign: 'center', marginTop: 8 },
  card: { borderWidth: 1, borderRadius: 18, overflow: 'hidden' },
  row: { alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14, gap: 12 },
  rowMain: { alignItems: 'center', gap: 12, flex: 1 },
  iconWrap: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  rowCopy: { flex: 1 },
  rowTitle: { fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  rowDetail: { fontSize: 11, fontFamily: 'Inter_400Regular', marginTop: 2 },
  stateOk: { alignItems: 'center', gap: 6 },
  stateOkText: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  stateLoading: { fontSize: 12, fontFamily: 'Inter_400Regular' },
  stateButton: { height: 38, borderRadius: 12, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  stateButtonText: { fontSize: 13, fontFamily: 'Inter_600SemiBold' },
  footnote: { fontSize: 12, fontFamily: 'Inter_400Regular', textAlign: 'center', lineHeight: 19 },
  testButton: { height: 48, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  testButtonText: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  testResult: { fontSize: 12, fontFamily: 'Inter_400Regular', textAlign: 'center' },
});
