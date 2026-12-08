import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import { useColors } from '@/hooks/useColors';

type PermissionState = 'granted' | 'askable' | 'blocked' | 'unknown';

export default function PermissionsOnboarding() {
  const colors = useColors();
  const { t, direction } = useAppPreferences();
  const rtl = direction === 'rtl';
  const [notificationsState, setNotificationsState] = useState<PermissionState>('unknown');
  const [micState, setMicState] = useState<PermissionState>('unknown');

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
  }, []);

  useEffect(() => {
    void refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  const askNotifications = useCallback(async () => {
    try {
      const result = await Notifications.requestPermissionsAsync();
      setNotificationsState(result.granted ? 'granted' : result.canAskAgain === false ? 'blocked' : 'askable');
      if (!result.granted && result.canAskAgain === false) await Linking.openSettings().catch(() => undefined);
    } catch {
      await Linking.openSettings().catch(() => undefined);
    }
  }, []);

  const askMic = useCallback(async () => {
    try {
      const result = await requestRecordingPermissionsAsync();
      setMicState(result.granted ? 'granted' : result.canAskAgain === false ? 'blocked' : 'askable');
      if (!result.granted && result.canAskAgain === false) await Linking.openSettings().catch(() => undefined);
    } catch {
      await Linking.openSettings().catch(() => undefined);
    }
  }, []);

  type Row = {
    key: string;
    icon: keyof typeof Feather.glyphMap;
    title: string;
    state: PermissionState | 'settings';
    onPress?: () => void;
  };

  const rows: Row[] = [
    {
      key: 'notifications',
      icon: 'bell',
      title: t('الإشعارات', 'Notifications'),
      state: notificationsState,
      onPress: () => {
        if (notificationsState === 'blocked') void Linking.openSettings().catch(() => undefined);
        else void askNotifications();
      },
    },
    {
      key: 'mic',
      icon: 'mic',
      title: t('الميكروفون', 'Microphone'),
      state: micState,
      onPress: () => {
        if (micState === 'blocked') void Linking.openSettings().catch(() => undefined);
        else void askMic();
      },
    },
    {
      key: 'calls',
      icon: 'phone-incoming',
      title: t('ظهور المكالمات على الشاشة', 'Calls on your screen'),
      state: 'settings',
      // Android 14+ full-screen-intent settings need a package-data intent that
      // Expo cannot send; the app settings page is the deepest direct link here.
      onPress: () => void Linking.openSettings().catch(() => undefined),
    },
    {
      key: 'battery',
      icon: 'battery-charging',
      title: t('البطارية بلا قيود', 'Unrestricted battery'),
      state: 'settings',
      // The battery-optimization screen is a global list; open the app's own
      // details page instead so there is nothing to search through.
      onPress: () => void Linking.openSettings().catch(() => undefined),
    },
    {
      key: 'files',
      icon: 'folder',
      title: t('الملفات والوسائط', 'Files and media'),
      state: 'settings',
      onPress: () => void Linking.openSettings().catch(() => undefined),
    },
  ];

  const renderState = (row: Row) => {
    if (row.state === 'granted') {
      return (
        <View style={[styles.stateOk, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
          <Text style={[styles.stateOkText, { color: colors.teal }]}>{t('سليم', 'OK')}</Text>
          <Feather name="check-circle" size={20} color={colors.teal} />
        </View>
      );
    }
    const label = row.state === 'askable'
      ? t('سماح', 'Allow')
      : t('فتح الإعدادات', 'Open settings');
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
        {rows.map((row, index) => (
          <View
            key={row.key}
            style={[
              styles.row,
              { flexDirection: rtl ? 'row-reverse' : 'row' },
              index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
            ]}
          >
            <View style={[styles.rowMain, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
              <View style={[styles.iconWrap, { backgroundColor: colors.navySoft }]}>
                <Feather name={row.icon} size={18} color={colors.primary} />
              </View>
              <Text style={[styles.rowTitle, { color: colors.foreground, writingDirection: direction }]}>{row.title}</Text>
            </View>
            {renderState(row)}
          </View>
        ))}
      </View>
      <Text style={[styles.footnote, { color: colors.mutedForeground, writingDirection: direction }]}>
        {t(
          'أندرويد لا يسمح للتطبيق بقراءة حالة ظهور المكالمات على الشاشة أو البطارية أو الملفات، لذلك تفتح هذه الصفوف الإعدادات مباشرة.',
          'Android does not let apps read the call-screen, battery or files states, so those rows open settings directly.',
        )}
      </Text>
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
  rowTitle: { flex: 1, fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  stateOk: { alignItems: 'center', gap: 6 },
  stateOkText: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  stateButton: { height: 38, borderRadius: 12, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  stateButtonText: { fontSize: 13, fontFamily: 'Inter_600SemiBold' },
  footnote: { fontSize: 12, fontFamily: 'Inter_400Regular', textAlign: 'center', lineHeight: 19 },
});
