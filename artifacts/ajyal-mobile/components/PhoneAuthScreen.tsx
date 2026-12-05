import React from 'react';
import { Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { BRAND_ICON } from '@/components/AjyalUI';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import { useColors } from '@/hooks/useColors';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';

type Role = 'student' | 'teacher';
type Mode = 'login' | 'signup';

type Props = {
  onSendCode: (input: { phone: string; mode: Mode; role: Role; fullName: string }) => Promise<void>;
  onVerifyCode: (input: { phone: string; code: string; mode: Mode; role: Role }) => Promise<void>;
  /** Hidden entry for app-store review: seven quick taps on the logo. */
  onHiddenEmailAccess?: () => void;
};

const CODE_LENGTH = 6;
const RESEND_SECONDS = 60;

// Soft radial glow built from stacked translucent circles (no radial gradient in RN).
function Glow({ style, color }: { style: object; color: string }) {
  return (
    <View pointerEvents="none" style={[styles.glow, style]}>
      {[380, 330, 280, 230, 180, 130, 90].map((size) => (
        <View key={size} style={{ position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: color, opacity: 0.13 }} />
      ))}
    </View>
  );
}

export default function PhoneAuthScreen({ onSendCode, onVerifyCode, onHiddenEmailAccess }: Props) {
  const colors = useColors();
  const { t } = useAppPreferences();
  const [mode, setMode] = React.useState<Mode>('login');
  const [step, setStep] = React.useState<'phone' | 'code'>('phone');
  const [role, setRole] = React.useState<Role>('student');
  const [fullName, setFullName] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = React.useState(0);
  const codeInputRef = React.useRef<TextInput>(null);
  const tapCount = React.useRef(0);
  const tapTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    if (secondsLeft <= 0) return undefined;
    const timer = setTimeout(() => setSecondsLeft((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [secondsLeft]);

  const isSignup = mode === 'signup';
  const phoneDigits = phone.replace(/\D/g, '');
  const lastFour = phoneDigits.slice(-4);

  const onLogoTap = () => {
    if (!onHiddenEmailAccess) return;
    tapCount.current += 1;
    if (tapTimer.current) clearTimeout(tapTimer.current);
    tapTimer.current = setTimeout(() => { tapCount.current = 0; }, 2500);
    if (tapCount.current >= 7) {
      tapCount.current = 0;
      onHiddenEmailAccess();
    }
  };

  const sendCode = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSendCode({ phone, mode, role, fullName });
      setCode('');
      setStep('code');
      setSecondsLeft(RESEND_SECONDS);
      setTimeout(() => codeInputRef.current?.focus(), 150);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('تعذر إرسال الرمز', 'Could not send the code'));
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    setBusy(true);
    setError(null);
    try {
      await onVerifyCode({ phone, code, mode, role });
    } catch (e) {
      setError(e instanceof Error ? e.message : t('رمز التحقق غير صحيح', 'The code is not correct'));
    } finally {
      setBusy(false);
    }
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
  };

  const validateAndSend = () => {
    if (isSignup && fullName.trim().length < 2) { setError(t('أدخل اسمك الكامل', 'Enter your full name')); return; }
    if (phoneDigits.replace(/^966/, '').replace(/^0+/, '').length < 9) { setError(t('أدخل رقم جوال سعودي صحيح يبدأ بـ 5', 'Enter a valid Saudi mobile number starting with 5')); return; }
    void sendCode();
  };
  const canVerify = code.length === CODE_LENGTH && !busy;
  const stepLabel = step === 'code'
    ? t('الخطوة 2 من 2', 'Step 2 of 2')
    : isSignup ? t('الخطوة 1 من 2', 'Step 1 of 2') : null;

  const title = step === 'code'
    ? t('أدخل رمز التحقق', 'Enter the code')
    : isSignup ? t('ابدأ رحلتك معنا', 'Start your journey with us') : t('أهلاً بعودتك', 'Welcome back');
  const body = step === 'code'
    ? t(`أرسلنا رمزًا مكوّنًا من 6 أرقام إلى جوالك المنتهي بـ ${lastFour}`, `We sent a 6-digit code to your phone ending in ${lastFour}`)
    : isSignup ? t('اختر نوع حسابك وابدأ بخطوة بسيطة.', 'Choose your account type and start with one simple step.') : t('أدخل رقم جوالك وسنرسل لك رمز التحقق للدخول.', "Enter your phone number and we'll text you a sign-in code.");

  const phoneField = (
    <>
      <Text style={[styles.label, { color: colors.foreground }]}>{t('رقم الجوال', 'Phone number')}</Text>
      <View style={styles.ringWrap}>
        {!isSignup ? <View pointerEvents="none" style={[styles.ring, { backgroundColor: colors.tealSoft }]} /> : null}
      <View style={[styles.phoneRow, { backgroundColor: colors.muted, borderColor: isSignup ? colors.border : colors.teal }, !isSignup && styles.phoneFocus]}>
        <View style={[styles.cc, { backgroundColor: colors.card, borderRightColor: colors.border }]}>
          <Text style={[styles.ccText, { color: colors.foreground }]}>+966</Text>
        </View>
        <TextInput
          testID="phone-input"
          value={phone}
          onChangeText={(value) => setPhone(value.replace(/[^\d\s]/g, '').slice(0, 12))}
          placeholder="5X XXX XXXX"
          placeholderTextColor="#A9B4C2"
          keyboardType="phone-pad"
          textContentType="telephoneNumber"
          autoComplete="tel"
          maxLength={12}
          style={[styles.phoneInput, { color: colors.foreground }]}
        />
      </View>
      </View>
    </>
  );

  const primary = (label: string, onPress: () => void, enabled: boolean, testID: string, dimWhenDisabled = false) => (
    <Pressable testID={testID} onPress={enabled ? onPress : undefined} style={({ pressed }) => [styles.btnWrap, { opacity: dimWhenDisabled && !enabled ? 0.55 : 1 }, pressed && enabled && styles.pressed]}>
      <LinearGradient colors={[colors.primary, '#1F5AA8', colors.teal]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.btn}>
        <Text style={[styles.btnText, { color: colors.primaryForeground }]}>{busy ? t('جارٍ التنفيذ...', 'Working…') : label}</Text>
        <Text style={[styles.btnArrow, { color: colors.primaryForeground }]}>←</Text>
      </LinearGradient>
    </Pressable>
  );

  return (
    <View style={[styles.screen, { backgroundColor: colors.muted }]}>
      <Glow style={styles.blobTop} color="#CFE9F2" />
      <Glow style={styles.blobBottom} color="#D4F0E3" />
      {stepLabel ? (
        <View style={[styles.stepChip, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.stepText, { color: colors.primary }]}>{stepLabel}</Text>
        </View>
      ) : null}
      <KeyboardAwareScrollViewCompat
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        bottomOffset={28}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Pressable testID="auth-logo" onPress={onLogoTap} style={[styles.logoHalo, { backgroundColor: colors.card, borderColor: colors.muted }]}>
            <Image source={BRAND_ICON} style={styles.logo} />
          </Pressable>
          <Text style={[styles.brand, { color: colors.teal }]}>أجيال المعرفة</Text>
          <Text style={[styles.title, { color: colors.primary }]}>{title}</Text>
          <Text style={[styles.body, { color: colors.mutedForeground }]}>{body}</Text>

          {step === 'phone' ? (
            <>
              {isSignup ? (
                <>
                  <View style={styles.roles}>
                    {([
                      { value: 'student' as const, title: t('طالب', 'Student'), sub: t('أبحث عن معلم', 'I need a teacher'), icon: 'book-open' as const },
                      { value: 'teacher' as const, title: t('معلم', 'Teacher'), sub: t('أريد التدريس', 'I want to teach'), icon: 'briefcase' as const },
                    ]).map((item) => {
                      const active = role === item.value;
                      return (
                        <Pressable key={item.value} testID={`signup-role-${item.value}`} accessibilityRole="radio" accessibilityState={{ selected: active }} onPress={() => setRole(item.value)} style={({ pressed }) => [styles.role, { backgroundColor: active ? colors.tealSoft : colors.card, borderColor: active ? colors.teal : colors.border, borderWidth: active ? 1.5 : 1 }, pressed && styles.pressed]}>
                          <View style={[styles.radio, { backgroundColor: active ? colors.teal : 'transparent', borderColor: active ? colors.teal : '#CBD3DD' }]}>
                            {active ? <Feather name="check" size={13} color="#fff" /> : null}
                          </View>
                          <View style={styles.roleCopy}>
                            <Text style={[styles.roleText, { color: active ? colors.primary : colors.foreground }]}>{item.title}</Text>
                            <Text style={[styles.roleSub, { color: colors.mutedForeground }]}>{item.sub}</Text>
                          </View>
                          <View style={[styles.roleIcon, { backgroundColor: active ? colors.teal : colors.muted }]}>
                            <Feather name={item.icon} size={19} color={active ? '#fff' : colors.mutedForeground} />
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Text style={[styles.label, { color: colors.foreground }]}>{t('الاسم الكامل', 'Full name')}</Text>
                  <TextInput
                    testID="fullname-input"
                    value={fullName}
                    onChangeText={setFullName}
                    placeholder={t('الاسم الكامل', 'Full name')}
                    placeholderTextColor={colors.mutedForeground}
                    textAlign="right"
                    style={[styles.nameInput, { backgroundColor: colors.muted, borderColor: colors.border, color: colors.foreground }]}
                  />
                </>
              ) : null}
              {phoneField}
              {primary(t('إرسال رمز التحقق', 'Send code'), validateAndSend, !busy, 'send-code-button')}
              {error ? <Text style={[styles.error, { color: colors.destructive }]}>{error}</Text> : null}
              <Pressable testID={isSignup ? 'login-mode-button' : 'signup-mode-button'} onPress={() => switchMode(isSignup ? 'login' : 'signup')} style={styles.alt}>
                <Text style={[styles.altText, { color: colors.mutedForeground }]}>
                  {isSignup ? t('لديك حساب؟ ', 'Have an account? ') : t('ليس لديك حساب؟ ', "Don't have an account? ")}
                  <Text style={[styles.altLink, { color: colors.primary }]}>{isSignup ? t('تسجيل الدخول', 'Sign in') : t('إنشاء حساب', 'Create account')}</Text>
                </Text>
              </Pressable>
              {isSignup && role === 'teacher' ? (
                <Text style={[styles.note, { color: colors.mutedForeground }]}>{t('حساب المعلم يحتاج مراجعة الإدارة قبل التفعيل', 'Teacher accounts require admin review before activation')}</Text>
              ) : null}
            </>
          ) : (
            <>
              <Pressable testID="code-boxes" onPress={() => codeInputRef.current?.focus()} style={styles.codes}>
                {Array.from({ length: CODE_LENGTH }).map((_, index) => {
                  const digit = code[index];
                  const focused = index === code.length && code.length < CODE_LENGTH;
                  return (
                    <View key={index} style={styles.codeCell}>
                      {focused ? <View pointerEvents="none" style={[styles.codeRing, { backgroundColor: colors.tealSoft }]} /> : null}
                      <View style={[styles.codeBox, { backgroundColor: digit ? colors.tealSoft : colors.muted, borderColor: digit ? '#BFE6D5' : colors.border }, focused && { backgroundColor: colors.card, borderColor: colors.teal, borderWidth: 1.5 }]}>
                        <Text style={[styles.codeDigit, { color: colors.primary }]}>{digit ?? ''}</Text>
                      </View>
                    </View>
                  );
                })}
                <TextInput
                  ref={codeInputRef}
                  testID="code-input"
                  value={code}
                  onChangeText={(value) => setCode(value.replace(/\D/g, '').slice(0, CODE_LENGTH))}
                  keyboardType="number-pad"
                  textContentType="oneTimeCode"
                  autoComplete="sms-otp"
                  maxLength={CODE_LENGTH}
                  caretHidden
                  style={styles.hiddenInput}
                />
              </Pressable>
              <View style={styles.meta}>
                <Pressable testID="change-phone-button" onPress={() => { setStep('phone'); setCode(''); setError(null); }}>
                  <Text style={[styles.metaLink, { color: colors.primary }]}>{t('تغيير رقم الجوال', 'Change number')}</Text>
                </Pressable>
                {secondsLeft > 0 ? (
                  <Text style={[styles.metaText, { color: colors.mutedForeground }]}>
                    {t('إعادة الإرسال بعد ', 'Resend in ')}
                    <Text style={{ color: colors.teal, fontFamily: 'Inter_700Bold' }}>{`00:${String(secondsLeft).padStart(2, '0')}`}</Text>
                  </Text>
                ) : (
                  <Pressable testID="resend-code-button" onPress={() => void sendCode()}>
                    <Text style={[styles.metaLink, { color: colors.teal }]}>{t('إعادة إرسال الرمز', 'Resend code')}</Text>
                  </Pressable>
                )}
              </View>
              {primary(t('تأكيد والدخول', 'Confirm and sign in'), () => void verify(), canVerify, 'verify-code-button', true)}
              {error ? <Text style={[styles.error, { color: colors.destructive }]}>{error}</Text> : null}
            </>
          )}
          {!(step === 'phone' && isSignup) ? <View style={styles.trust}>
            <Feather name="shield" size={12} color={colors.teal} />
            <Text style={[styles.trustText, { color: colors.mutedForeground }]}>{t('بياناتك محمية ومصادقتك آمنة', 'Your data is protected and your sign-in is secure')}</Text>
          </View> : null}
        </View>
      </KeyboardAwareScrollViewCompat>
      <View style={styles.legal}>
        <Pressable testID="terms-link" onPress={() => router.push('/terms')}><Text style={[styles.legalText, { color: colors.mutedForeground }]}>{t('شروط الاستخدام', 'Terms of use')}</Text></Pressable>
        <Text style={[styles.legalText, { color: colors.mutedForeground, marginHorizontal: 6 }]}>·</Text>
        <Pressable testID="privacy-link" onPress={() => router.push('/privacy')}><Text style={[styles.legalText, { color: colors.mutedForeground }]}>{t('سياسة الخصوصية', 'Privacy policy')}</Text></Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, overflow: 'hidden' },
  glow: { position: 'absolute', width: 380, height: 380, alignItems: 'center', justifyContent: 'center' },
  blobTop: { right: -120, top: -150 },
  blobBottom: { left: -150, bottom: -150 },
  stepChip: { position: 'absolute', top: 56, left: 24, zIndex: 3, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 99, borderWidth: 1 },
  stepText: { fontSize: 11, fontFamily: 'Inter_600SemiBold' },
  scroll: { flex: 1 },
  scrollContent: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 22, paddingTop: 70, paddingBottom: 60 },
  card: { borderRadius: 32, borderWidth: 1, paddingHorizontal: 22, paddingTop: 54, paddingBottom: 22, shadowColor: '#173E8C', shadowOpacity: 0.12, shadowRadius: 30, shadowOffset: { width: 0, height: 24 }, elevation: 8 },
  logoHalo: { position: 'absolute', top: -36, alignSelf: 'center', width: 72, height: 72, borderRadius: 24, borderWidth: 6, alignItems: 'center', justifyContent: 'center', shadowColor: '#173E8C', shadowOpacity: 0.2, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 6, zIndex: 2 },
  logo: { width: 56, height: 56, borderRadius: 16 },
  brand: { fontSize: 11, fontFamily: 'Inter_600SemiBold', textAlign: 'center', writingDirection: 'rtl' },
  title: { fontSize: 27, lineHeight: 38, fontFamily: 'Inter_700Bold', textAlign: 'center', writingDirection: 'rtl', marginTop: 4 },
  body: { fontSize: 12.5, lineHeight: 21, fontFamily: 'Inter_400Regular', textAlign: 'center', writingDirection: 'rtl', marginTop: 6, marginHorizontal: 8, marginBottom: 20 },
  label: { fontSize: 11, fontFamily: 'Inter_600SemiBold', textAlign: 'right', writingDirection: 'rtl', marginBottom: 7 },
  ringWrap: { marginBottom: 14 },
  ring: { position: 'absolute', top: -4, left: -4, right: -4, bottom: -4, borderRadius: 20 },
  phoneRow: { flexDirection: 'row', height: 58, borderRadius: 16, borderWidth: 1, overflow: 'hidden' },
  phoneFocus: { borderWidth: 1.5 },
  cc: { paddingHorizontal: 14, justifyContent: 'center', borderRightWidth: 1 },
  ccText: { fontSize: 15, fontFamily: 'Inter_700Bold' },
  phoneInput: { flex: 1, paddingHorizontal: 14, fontSize: 20, letterSpacing: 1.5, fontFamily: 'Inter_600SemiBold', textAlign: 'left' },
  nameInput: { height: 54, borderRadius: 16, borderWidth: 1, paddingHorizontal: 16, fontSize: 13, fontFamily: 'Inter_400Regular', writingDirection: 'rtl', marginBottom: 14 },
  roles: { gap: 9, marginBottom: 14 },
  role: { flexDirection: 'row', alignItems: 'center', height: 62, borderRadius: 18, paddingHorizontal: 14, gap: 12 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  roleCopy: { flex: 1, alignItems: 'flex-end' },
  roleIcon: { width: 38, height: 38, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  roleText: { fontSize: 14, lineHeight: 20, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  roleSub: { fontSize: 10.5, lineHeight: 15, fontFamily: 'Inter_400Regular', writingDirection: 'rtl' },
  btnWrap: { borderRadius: 16, shadowColor: '#173E8C', shadowOpacity: 0.28, shadowRadius: 12, shadowOffset: { width: 0, height: 10 }, elevation: 5 },
  btn: { height: 56, borderRadius: 16, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'center', gap: 10 },
  btnText: { fontSize: 15, fontFamily: 'Inter_700Bold' },
  btnArrow: { fontSize: 16, fontFamily: 'Inter_700Bold' },
  pressed: { opacity: 0.85 },
  error: { fontSize: 12, lineHeight: 19, fontFamily: 'Inter_500Medium', textAlign: 'center', writingDirection: 'rtl', marginTop: 12 },
  alt: { alignItems: 'center', marginTop: 16 },
  altText: { fontSize: 12, fontFamily: 'Inter_400Regular', writingDirection: 'rtl' },
  altLink: { fontFamily: 'Inter_700Bold' },
  note: { fontSize: 11, fontFamily: 'Inter_400Regular', textAlign: 'center', writingDirection: 'rtl', marginTop: 8 },
  codes: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  codeCell: { flex: 1 },
  codeBox: { height: 60, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  codeRing: { position: 'absolute', top: -5, left: -5, right: -5, bottom: -5, borderRadius: 20 },
  codeDigit: { fontSize: 24, fontFamily: 'Inter_700Bold' },
  hiddenInput: { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', opacity: 0.01 },
  meta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginHorizontal: 2, marginBottom: 16 },
  metaText: { fontSize: 11.5, fontFamily: 'Inter_400Regular', writingDirection: 'rtl' },
  metaLink: { fontSize: 11.5, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  trust: { flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 12 },
  trustText: { fontSize: 10.5, fontFamily: 'Inter_400Regular', writingDirection: 'rtl' },
  legal: { position: 'absolute', bottom: 26, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center' },
  legalText: { fontSize: 10.5, fontFamily: 'Inter_400Regular', writingDirection: 'rtl' },
});
