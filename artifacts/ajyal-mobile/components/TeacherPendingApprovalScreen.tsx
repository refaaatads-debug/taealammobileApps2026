import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { BRAND_ICON } from '@/components/AjyalUI';
import { useColors } from '@/hooks/useColors';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';

type Props = {
  status: 'pending' | 'rejected';
  onLogout: () => void;
};

/** Full-screen hold for teachers waiting on the admin decision. */
export default function TeacherPendingApprovalScreen({ status, onLogout }: Props) {
  const colors = useColors();
  const { t } = useAppPreferences();
  const rejected = status === 'rejected';

  return (
    <View style={[styles.screen, { backgroundColor: colors.muted }]}>
      <View pointerEvents="none" style={[styles.blob, styles.blobTop, { backgroundColor: '#CFE9F2' }]} />
      <View pointerEvents="none" style={[styles.blob, styles.blobBottom, { backgroundColor: '#D4F0E3' }]} />
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={[styles.logoHalo, { backgroundColor: colors.card, borderColor: colors.muted }]}>
          <Image source={BRAND_ICON} style={styles.logo} />
        </View>
        <View style={[styles.iconWrap, { backgroundColor: rejected ? colors.muted : colors.tealSoft }]}>
          <Feather name={rejected ? 'x-circle' : 'clock'} size={30} color={rejected ? colors.destructive : colors.teal} />
        </View>
        <Text style={[styles.title, { color: colors.primary }]}>
          {rejected ? t('لم تتم الموافقة على الحساب', 'Your account was not approved') : t('حسابك قيد المراجعة', 'Your account is under review')}
        </Text>
        <Text style={[styles.body, { color: colors.mutedForeground }]}>
          {rejected
            ? t('راجعت الإدارة بياناتك ولم تعتمد الحساب. تواصل مع الدعم لمزيد من التفاصيل.', 'The administration reviewed your details and did not approve the account. Contact support for more details.')
            : t('استلمنا بياناتك كاملة. يراجع فريق أجيال حسابك الآن، وسيصلك إشعار فور اعتماد حسابك كمعلم. لا يمكن استخدام الحساب قبل الاعتماد.', 'We received your complete details. The Ajyal team is reviewing your account now, and you will be notified as soon as it is approved. The account cannot be used before approval.')}
        </Text>
        <Pressable testID="tp-logout" onPress={onLogout} style={styles.logout}>
          <Text style={[styles.logoutText, { color: colors.mutedForeground }]}>{t('تسجيل الخروج', 'Sign out')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 22 },
  blob: { position: 'absolute', width: 380, height: 380, borderRadius: 190, opacity: 0.3 },
  blobTop: { right: -120, top: -150 },
  blobBottom: { left: -150, bottom: -150 },
  card: { width: '100%', borderRadius: 32, borderWidth: 1, paddingHorizontal: 22, paddingTop: 54, paddingBottom: 18, alignItems: 'center', shadowColor: '#173E8C', shadowOpacity: 0.12, shadowRadius: 30, shadowOffset: { width: 0, height: 24 }, elevation: 8 },
  logoHalo: { position: 'absolute', top: -36, alignSelf: 'center', width: 72, height: 72, borderRadius: 24, borderWidth: 6, alignItems: 'center', justifyContent: 'center', shadowColor: '#173E8C', shadowOpacity: 0.2, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 6, zIndex: 2 },
  logo: { width: 56, height: 56, borderRadius: 16 },
  iconWrap: { width: 64, height: 64, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginTop: 8, marginBottom: 14 },
  title: { fontSize: 22, lineHeight: 32, fontFamily: 'Inter_700Bold', textAlign: 'center', writingDirection: 'rtl' },
  body: { fontSize: 13, lineHeight: 22, fontFamily: 'Inter_400Regular', textAlign: 'center', writingDirection: 'rtl', marginTop: 8, marginHorizontal: 4 },
  logout: { alignItems: 'center', marginTop: 18, paddingVertical: 6 },
  logoutText: { fontSize: 12, fontFamily: 'Inter_500Medium', writingDirection: 'rtl' },
});
