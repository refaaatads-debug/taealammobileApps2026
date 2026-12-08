import React from 'react';
import { router } from 'expo-router';
import { Header, Screen } from '@/components/AjyalUI';
import NotificationTestScreen from '@/components/NotificationTestScreen';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';

export default function NotificationTestRoute() {
  const { t } = useAppPreferences();
  return (
    <Screen>
      <Header title={t('اختبار الإشعارات', 'Notification test')} onBack={() => router.back()} />
      <NotificationTestScreen />
    </Screen>
  );
}
