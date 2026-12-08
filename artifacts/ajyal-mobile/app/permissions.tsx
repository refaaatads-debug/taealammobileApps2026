import React from 'react';
import { router } from 'expo-router';
import { Header, Screen } from '@/components/AjyalUI';
import PermissionsOnboarding from '@/components/PermissionsOnboarding';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';

export default function PermissionsScreen() {
  const { t } = useAppPreferences();
  return (
    <Screen scroll={false}>
      <Header title={t('الأذونات', 'Permissions')} onBack={() => router.back()} />
      <PermissionsOnboarding includeNotifications={false} />
    </Screen>
  );
}
