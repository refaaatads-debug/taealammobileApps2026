import React from 'react';
import { Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { BRAND_ICON } from '@/components/AjyalUI';
import PhoneChangeCodePrompt from '@/components/PhoneChangeCodePrompt';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import { useColors } from '@/hooks/useColors';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';

export type CompletionRole = 'student' | 'teacher';

export type CompletionValues = {
  fullName: string;
  /** Local digits, no country code. */
  phone: string;
  studentStage: string;
  gender: 'male' | 'female' | '';
  selectedSubject: string | null;
  teachingStages: string[];
  // Teacher gate fields (unused by the student gate).
  bio: string;
  yearsExperience: string;
  nationality: string;
  availableFrom: string;
  availableTo: string;
  availableDays: string[];
  bankName: string;
  iban: string;
  accountHolder: string;
};

type Props = {
  role: CompletionRole;
  initial: CompletionValues;
  subjects: { id: string; name: string }[];
  saving: boolean;
  error: string | null;
  onSubmit: (values: CompletionValues) => void;
  onLogout: () => void;
  /** Local digits awaiting the SMS code; when set, the code step replaces the form. */
  awaitingCode?: string | null;
  onConfirmCode?: (code: string) => void;
  onCancelCode?: () => void;
};

// Same stage names the profile tab and the backend already use.
export const COMPLETION_STAGES = ['رياض الأطفال', 'الابتدائية', 'المتوسطة', 'الثانوية', 'قدرات', 'تحصيلي'];
const STAGE_EN: Record<string, string> = {
  'رياض الأطفال': 'Kindergarten',
  'الابتدائية': 'Primary',
  'المتوسطة': 'Middle school',
  'الثانوية': 'High school',
  'قدرات': 'Qudurat',
  'تحصيلي': 'Tahsili',
};

export default function CompleteProfileScreen({ role, initial, subjects, saving, error, onSubmit, onLogout, awaitingCode, onConfirmCode, onCancelCode }: Props) {
  const colors = useColors();
  const { t } = useAppPreferences();
  const teacher = role === 'teacher';
  const [values, setValues] = React.useState<CompletionValues>(initial);
  const [localError, setLocalError] = React.useState<string | null>(null);
  const set = (patch: Partial<CompletionValues>) => { setValues((current) => ({ ...current, ...patch })); setLocalError(null); };

  // Phone signup already verified this number (saved to the profile at account creation), so don't ask for it again.
  const phoneLocked = !teacher && initial.phone.replace(/\D/g, '').length > 0;

  const submit = () => {
    if (saving) return;
    if (values.fullName.trim().length < 2) { setLocalError(t('أدخل اسمك الكامل', 'Enter your full name')); return; }
    if (!teacher && !phoneLocked && !/^5\d{8}$/.test(values.phone.replace(/\D/g, ''))) { setLocalError(t('أدخل رقم جوال سعودي صحيح يبدأ بـ 5', 'Enter a valid Saudi mobile number starting with 5')); return; }
    if (!teacher && !values.studentStage) { setLocalError(t('اختر المرحلة الدراسية', 'Choose your school stage')); return; }
    if (teacher && !values.gender) { setLocalError(t('اختر معلم أو معلمة', 'Choose male or female teacher')); return; }
    onSubmit({ ...values, phone: values.phone.replace(/\D/g, '') });
  };

  const chip = (key: string, label: string, active: boolean, onPress: () => void, testID: string) => (
    <Pressable key={key} testID={testID} onPress={onPress} style={({ pressed }) => [styles.chip, { backgroundColor: active ? colors.tealSoft : colors.muted, borderColor: active ? colors.teal : colors.border, borderWidth: active ? 1.5 : 1 }, pressed && styles.pressed]}>
      {active ? <Feather name="check" size={13} color={colors.teal} /> : null}
      <Text style={[styles.chipText, { color: active ? colors.primary : colors.mutedForeground }]}>{label}</Text>
    </Pressable>
  );

  const err = error ?? localError;

  return (
    <View style={[styles.screen, { backgroundColor: colors.muted }]}>
      <View pointerEvents="none" style={[styles.blob, styles.blobTop, { backgroundColor: '#CFE9F2' }]} />
      <View pointerEvents="none" style={[styles.blob, styles.blobBottom, { backgroundColor: '#D4F0E3' }]} />
      <KeyboardAwareScrollViewCompat style={styles.scroll} contentContainerStyle={styles.content} bottomOffset={28} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={[styles.logoHalo, { backgroundColor: colors.card, borderColor: colors.muted }]}>
            <Image source={BRAND_ICON} style={styles.logo} />
          </View>
          <Text style={[styles.brand, { color: colors.teal }]}>{teacher ? t('حساب معلم', 'Teacher account') : t('حساب طالب', 'Student account')}</Text>
          <Text style={[styles.title, { color: colors.primary }]}>{t('استكمال البيانات', 'Complete your details')}</Text>
          <Text style={[styles.body, { color: colors.mutedForeground }]}>
            {teacher
              ? t('نحتاج بعض المعلومات لإكمال حسابك قبل البدء في التدريس', 'We need a few details to finish your account before you start teaching')
              : t('نحتاج بعض المعلومات لإكمال حسابك قبل البدء في التعلم', 'We need a few details to finish your account before you start learning')}
          </Text>

          {awaitingCode ? (
            <PhoneChangeCodePrompt
              phoneLocal={awaitingCode}
              saving={saving}
              error={err}
              onConfirm={(code) => onConfirmCode?.(code)}
              onCancel={() => onCancelCode?.()}
            />
          ) : (
          <>
          <Text style={[styles.label, { color: colors.foreground }]}>{t('الاسم الكامل', 'Full name')}</Text>
          <TextInput testID="cp-name" value={values.fullName} onChangeText={(v) => set({ fullName: v })} placeholder={t('الاسم الكامل', 'Full name')} placeholderTextColor={colors.mutedForeground} textAlign="right" style={[styles.input, { backgroundColor: colors.muted, borderColor: colors.border, color: colors.foreground }]} />

          {teacher ? (
            <>
              <Text style={[styles.label, { color: colors.foreground }]}>{t('أنت معلم أم معلمة؟ (إلزامي)', 'Are you a male or female teacher? (required)')}</Text>
              <View style={styles.chips}>
                {chip('female', t('معلمة', 'Female teacher'), values.gender === 'female', () => set({ gender: 'female' }), 'cp-gender-female')}
                {chip('male', t('معلم', 'Male teacher'), values.gender === 'male', () => set({ gender: 'male' }), 'cp-gender-male')}
              </View>
            </>
          ) : (
            <>
              <Text style={[styles.label, { color: colors.foreground }]}>{t('رقم الجوال', 'Phone number')}</Text>
              <View style={[styles.phoneRow, { backgroundColor: colors.muted, borderColor: colors.border }]}>
                <View style={[styles.cc, { backgroundColor: colors.card, borderRightColor: colors.border }]}><Text style={[styles.ccText, { color: colors.foreground }]}>+966</Text></View>
                <TextInput testID="cp-phone" editable={!phoneLocked} selectTextOnFocus={!phoneLocked} value={values.phone} onChangeText={(v) => set({ phone: v.replace(/[^\d\s]/g, '').slice(0, 12) })} placeholder="5X XXX XXXX" placeholderTextColor="#A9B4C2" keyboardType="phone-pad" style={[styles.phoneInput, { color: colors.foreground }]} />
              </View>
              {phoneLocked ? <Text style={[styles.phoneNote, { color: colors.mutedForeground }]}>{t('سجّلت بهذا الرقم وتم التحقق منه', 'You signed up with this verified number')}</Text> : null}

              <Text style={[styles.label, { color: colors.foreground }]}>{t('المرحلة الدراسية', 'School stage')}</Text>
              <View style={styles.chips}>
                {COMPLETION_STAGES.map((s) => chip(s, t(s, STAGE_EN[s] ?? s), values.studentStage === s, () => set({ studentStage: s }), `cp-stage-${s}`))}
              </View>
            </>
          )}

          <Pressable testID="cp-submit" onPress={submit} style={({ pressed }) => [styles.btnWrap, pressed && styles.pressed, { marginTop: 8 }]}>
            <LinearGradient colors={[colors.primary, '#1F5AA8', colors.teal]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.btn}>
              <Text style={[styles.btnText, { color: colors.primaryForeground }]}>{saving ? t('جارٍ الحفظ...', 'Saving…') : t('حفظ والمتابعة', 'Save and continue')}</Text>
              <Text style={[styles.btnArrow, { color: colors.primaryForeground }]}>←</Text>
            </LinearGradient>
          </Pressable>
          {err ? <Text style={[styles.error, { color: colors.destructive }]}>{err}</Text> : null}
          </>
          )}
          <Pressable testID="cp-logout" onPress={onLogout} style={styles.logout}>
            <Text style={[styles.logoutText, { color: colors.mutedForeground }]}>{t('تسجيل الخروج', 'Sign out')}</Text>
          </Pressable>
        </View>
      </KeyboardAwareScrollViewCompat>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, overflow: 'hidden' },
  blob: { position: 'absolute', width: 380, height: 380, borderRadius: 190, opacity: 0.3 },
  blobTop: { right: -120, top: -150 },
  blobBottom: { left: -150, bottom: -150 },
  scroll: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 22, paddingTop: 70, paddingBottom: 40 },
  card: { borderRadius: 32, borderWidth: 1, paddingHorizontal: 22, paddingTop: 54, paddingBottom: 18, shadowColor: '#173E8C', shadowOpacity: 0.12, shadowRadius: 30, shadowOffset: { width: 0, height: 24 }, elevation: 8 },
  logoHalo: { position: 'absolute', top: -36, alignSelf: 'center', width: 72, height: 72, borderRadius: 24, borderWidth: 6, alignItems: 'center', justifyContent: 'center', shadowColor: '#173E8C', shadowOpacity: 0.2, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 6, zIndex: 2 },
  logo: { width: 56, height: 56, borderRadius: 16 },
  brand: { fontSize: 11, fontFamily: 'Inter_600SemiBold', textAlign: 'center', writingDirection: 'rtl' },
  title: { fontSize: 25, lineHeight: 36, fontFamily: 'Inter_700Bold', textAlign: 'center', writingDirection: 'rtl', marginTop: 2 },
  body: { fontSize: 12.5, lineHeight: 21, fontFamily: 'Inter_400Regular', textAlign: 'center', writingDirection: 'rtl', marginTop: 4, marginHorizontal: 6, marginBottom: 18 },
  label: { fontSize: 11, fontFamily: 'Inter_600SemiBold', textAlign: 'right', writingDirection: 'rtl', marginBottom: 7 },
  input: { height: 54, borderRadius: 16, borderWidth: 1, paddingHorizontal: 16, fontSize: 13, fontFamily: 'Inter_400Regular', writingDirection: 'rtl', marginBottom: 14 },
  phoneRow: { flexDirection: 'row', height: 56, borderRadius: 16, borderWidth: 1, overflow: 'hidden', marginBottom: 14 },
  cc: { paddingHorizontal: 14, justifyContent: 'center', borderRightWidth: 1 },
  ccText: { fontSize: 15, fontFamily: 'Inter_700Bold' },
  phoneNote: { fontSize: 12, marginTop: -8, marginBottom: 12, textAlign: 'right', fontFamily: 'Inter_400Regular' },
  phoneInput: { flex: 1, paddingHorizontal: 14, fontSize: 19, letterSpacing: 1.5, fontFamily: 'Inter_600SemiBold', textAlign: 'left' },
  chips: { flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 14, height: 40, borderRadius: 14 },
  chipText: { fontSize: 12, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  btnWrap: { borderRadius: 16, shadowColor: '#173E8C', shadowOpacity: 0.28, shadowRadius: 12, shadowOffset: { width: 0, height: 10 }, elevation: 5 },
  btn: { height: 56, borderRadius: 16, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'center', gap: 10 },
  btnText: { fontSize: 15, fontFamily: 'Inter_700Bold' },
  btnArrow: { fontSize: 16, fontFamily: 'Inter_700Bold' },
  pressed: { opacity: 0.85 },
  error: { fontSize: 12, lineHeight: 19, fontFamily: 'Inter_500Medium', textAlign: 'center', writingDirection: 'rtl', marginTop: 12 },
  logout: { alignItems: 'center', marginTop: 14, paddingVertical: 6 },
  logoutText: { fontSize: 12, fontFamily: 'Inter_500Medium', writingDirection: 'rtl' },
});
