import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useColors } from '@/hooks/useColors';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';

type Props = {
  /** Local digits the code was sent to (shown with +966). */
  phoneLocal: string;
  saving: boolean;
  error: string | null;
  onConfirm: (code: string) => void;
  onCancel: () => void;
};

/** Code-entry step for verifying a new login phone (Supabase phone_change SMS code). */
export default function PhoneChangeCodePrompt({ phoneLocal, saving, error, onConfirm, onCancel }: Props) {
  const colors = useColors();
  const { t } = useAppPreferences();
  const [code, setCode] = React.useState('');

  return (
    <View>
      <View style={[styles.iconWrap, { backgroundColor: colors.tealSoft }]}>
        <Feather name="message-square" size={24} color={colors.teal} />
      </View>
      <Text style={[styles.title, { color: colors.primary }]}>{t('أدخل رمز التحقق', 'Enter the verification code')}</Text>
      <Text style={[styles.body, { color: colors.mutedForeground }]}>
        {t('أرسلنا رمزًا برسالة نصية إلى الرقم', 'We texted a code to')}{' '}
        <Text style={{ fontFamily: 'Inter_700Bold' }}>+966 {phoneLocal}</Text>
      </Text>
      <TextInput
        testID="phone-change-code"
        value={code}
        onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
        placeholder="••••••"
        placeholderTextColor="#A9B4C2"
        keyboardType="number-pad"
        maxLength={6}
        style={[styles.codeInput, { backgroundColor: colors.muted, borderColor: colors.border, color: colors.foreground }]}
      />
      {error ? <Text style={[styles.error, { color: '#C24545' }]}>{error}</Text> : null}
      <Pressable testID="phone-change-confirm" disabled={saving || code.length < 4} onPress={() => onConfirm(code)} style={({ pressed }) => [styles.btnWrap, pressed && styles.pressed, (saving || code.length < 4) && { opacity: 0.6 }]}>
        <LinearGradient colors={[colors.primary, '#1F5AA8', colors.teal]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.btn}>
          <Text style={[styles.btnText, { color: colors.primaryForeground }]}>{saving ? t('جارٍ التحقق...', 'Verifying…') : t('تأكيد الرقم', 'Confirm number')}</Text>
        </LinearGradient>
      </Pressable>
      <Pressable testID="phone-change-cancel" onPress={onCancel} disabled={saving} style={styles.cancelWrap}>
        <Text style={[styles.cancel, { color: colors.mutedForeground }]}>{t('تغيير الرقم', 'Change the number')}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  iconWrap: { width: 52, height: 52, borderRadius: 18, alignItems: 'center', justifyContent: 'center', alignSelf: 'center', marginBottom: 12 },
  title: { fontSize: 20, fontFamily: 'Inter_700Bold', textAlign: 'center', marginBottom: 8 },
  body: { fontSize: 14, fontFamily: 'Inter_400Regular', textAlign: 'center', marginBottom: 18, lineHeight: 22 },
  codeInput: { height: 56, borderRadius: 16, borderWidth: 1, textAlign: 'center', fontSize: 22, letterSpacing: 8, fontFamily: 'Inter_600SemiBold', marginBottom: 10 },
  error: { fontSize: 13, textAlign: 'center', marginBottom: 8, fontFamily: 'Inter_400Regular' },
  btnWrap: { borderRadius: 18, overflow: 'hidden', marginTop: 4 },
  btn: { height: 54, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontSize: 16, fontFamily: 'Inter_700Bold' },
  pressed: { opacity: 0.85 },
  cancelWrap: { alignItems: 'center', marginTop: 14 },
  cancel: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
});
