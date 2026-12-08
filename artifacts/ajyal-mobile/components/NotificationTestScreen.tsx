import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Icon, type IconName } from '@/components/AjyalUI';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import { useColors } from '@/hooks/useColors';

type RowState = 'loading' | 'ok' | 'action';

type StatusRow = {
  key: string;
  icon: IconName;
  title: string;
  state: RowState;
  detail?: string;
  actionLabel?: string;
  onAction?: () => void;
};

const MESSAGE_CHANNEL = 'message-notifications-v2';
const SESSION_CHANNEL = 'session-notifications-v2';

async function openAppSettings(): Promise<void> {
  await Linking.openSettings().catch(() => undefined);
}

async function openSystemSetting(action: string): Promise<void> {
  try {
    await Linking.sendIntent(action);
  } catch {
    await openAppSettings();
  }
}

export default function NotificationTestScreen() {
  const colors = useColors();
  const { t, direction } = useAppPreferences();
  const [notifGranted, setNotifGranted] = useState<boolean | null>(null);
  const [notifBlocked, setNotifBlocked] = useState(false);
  const [channelsOk, setChannelsOk] = useState<boolean | null>(null);
  const [deviceState, setDeviceState] = useState<'loading' | 'ok' | 'failed'>('loading');
  const [testState, setTestState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');

  const refresh = useCallback(async () => {
    if (Platform.OS === 'web') return;
    try {
      const permission = await Notifications.getPermissionsAsync();
      setNotifGranted(permission.granted);
      setNotifBlocked(!permission.granted && permission.canAskAgain === false);
    } catch {
      setNotifGranted(null);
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
    if (notifBlocked) {
      await openAppSettings();
      return;
    }
    try {
      await Notifications.requestPermissionsAsync();
    } catch {
      await openAppSettings();
    }
    await refresh();
  }, [notifBlocked, refresh]);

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

  const rows: StatusRow[] = [
    {
      key: 'permission',
      icon: 'bell',
      title: t('إذن الإشعارات', 'Notification permission'),
      state: notifGranted === null ? 'loading' : notifGranted ? 'ok' : 'action',
      actionLabel: notifBlocked ? t('فتح الإعدادات', 'Open settings') : t('سماح', 'Allow'),
      onAction: () => void askNotifications(),
    },
    {
      key: 'channels',
      icon: 'message-circle',
      title: t('إشعارات الرسائل والطلبات', 'Message and request notifications'),
      state: channelsOk === null ? 'loading' : channelsOk ? 'ok' : 'action',
      actionLabel: t('فتح الإعدادات', 'Open settings'),
      onAction: () => void openAppSettings(),
    },
    {
      key: 'device',
      icon: 'smartphone',
      title: t('تسجيل جهازك', 'Device registration'),
      state: deviceState === 'loading' ? 'loading' : deviceState === 'ok' ? 'ok' : 'action',
      detail: deviceState === 'ok' ? 'Firebase (FCM)' : undefined,
      actionLabel: t('إعادة المحاولة', 'Retry'),
      onAction: () => void refreshDevice(),
    },
    {
      key: 'background',
      icon: 'refresh-cw',
      title: t('العمل في الخلفية', 'Background work'),
      state: 'action',
      actionLabel: t('فتح الإعدادات', 'Open settings'),
      onAction: () => void openAppSettings(),
    },
    {
      key: 'battery',
      icon: 'battery-charging',
      title: t('تحسين البطارية', 'Battery optimization'),
      state: 'action',
      actionLabel: t('فتح الإعدادات', 'Open settings'),
      onAction: () => void openSystemSetting('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS'),
    },
    {
      key: 'autostart',
      icon: 'zap',
      title: t('التشغيل التلقائي', 'Auto start'),
      state: 'action',
      actionLabel: t('فتح الإعدادات', 'Open settings'),
      onAction: () => void openAppSettings(),
    },
  ];

  return (
    <View style={styles.root}>
      <Text style={[styles.heading, { color: colors.foreground, writingDirection: direction }]}>
        {t('حالة الإشعارات على جهازك', 'Notification status on your device')}
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        {rows.map((row, index) => (
          <View
            key={row.key}
            style={[
              styles.row,
              { flexDirection: direction === 'rtl' ? 'row-reverse' : 'row' },
              index > 0 && { borderTopWidth: 1, borderTopColor: colors.border },
            ]}
          >
            <View style={[styles.rowIcon, { backgroundColor: row.state === 'ok' ? colors.tealSoft : colors.navySoft }]}>
              <Icon name={row.state === 'ok' ? 'check' : row.icon} size={16} color={row.state === 'ok' ? colors.teal : colors.primary} />
            </View>
            <View style={styles.rowCopy}>
              <Text style={[styles.rowTitle, { color: colors.foreground, writingDirection: direction, textAlign: direction === 'rtl' ? 'right' : 'left' }]}>{row.title}</Text>
              {row.detail ? (
                <Text style={[styles.rowDetail, { color: colors.mutedForeground, writingDirection: direction, textAlign: direction === 'rtl' ? 'right' : 'left' }]}>{row.detail}</Text>
              ) : null}
            </View>
            {row.state === 'ok' ? (
              <Text style={[styles.okText, { color: colors.teal }]}>{t('سليم', 'OK')}</Text>
            ) : row.state === 'loading' ? (
              <Text style={[styles.loadingText, { color: colors.mutedForeground }]}>{t('جارٍ الفحص...', 'Checking...')}</Text>
            ) : (
              <Pressable accessibilityRole="button" onPress={row.onAction} style={[styles.rowButton, { backgroundColor: colors.primary }]}>
                <Text style={[styles.rowButtonText, { color: colors.primaryForeground }]}>{row.actionLabel}</Text>
              </Pressable>
            )}
          </View>
        ))}
      </View>
      <Text style={[styles.note, { color: colors.mutedForeground, writingDirection: direction }]}>
        {t('أندرويد لا يسمح للتطبيق بقراءة حالة العمل في الخلفية أو البطارية أو التشغيل التلقائي، لذلك تفتح هذه الصفوف الإعدادات مباشرة.', 'Android does not let apps read background, battery or auto-start status, so these rows open settings directly.')}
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
  root: { gap: 14, paddingTop: 8 },
  heading: { fontSize: 17, fontFamily: 'Inter_700Bold', textAlign: 'center' },
  card: { borderWidth: 1, borderRadius: 18, overflow: 'hidden' },
  row: { alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 13 },
  rowIcon: { width: 30, height: 30, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  rowCopy: { flex: 1 },
  rowTitle: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  rowDetail: { fontSize: 11, fontFamily: 'Inter_400Regular', marginTop: 2 },
  okText: { fontSize: 13, fontFamily: 'Inter_700Bold' },
  loadingText: { fontSize: 12, fontFamily: 'Inter_400Regular' },
  rowButton: { height: 34, borderRadius: 11, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  rowButtonText: { fontSize: 12, fontFamily: 'Inter_600SemiBold' },
  note: { fontSize: 11, fontFamily: 'Inter_400Regular', lineHeight: 17 },
  testButton: { height: 48, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  testButtonText: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  testResult: { fontSize: 12, fontFamily: 'Inter_400Regular', textAlign: 'center' },
});
