import React from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as DocumentPicker from 'expo-document-picker';
import { BRAND_ICON } from '@/components/AjyalUI';
import PhoneChangeCodePrompt from '@/components/PhoneChangeCodePrompt';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import { COMPLETION_STAGES, type CompletionValues } from '@/components/CompleteProfileScreen';
import type { ProfileCertificate } from '@/lib/profilePersistence';
import { useColors } from '@/hooks/useColors';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';

// Same weekday keys/labels the profile tab uses for available_days.
const WEEK_DAYS = [
  { key: 'sunday', ar: 'الأحد', en: 'Sunday' },
  { key: 'monday', ar: 'الإثنين', en: 'Monday' },
  { key: 'tuesday', ar: 'الثلاثاء', en: 'Tuesday' },
  { key: 'wednesday', ar: 'الأربعاء', en: 'Wednesday' },
  { key: 'thursday', ar: 'الخميس', en: 'Thursday' },
  { key: 'friday', ar: 'الجمعة', en: 'Friday' },
  { key: 'saturday', ar: 'السبت', en: 'Saturday' },
];
const STAGE_EN: Record<string, string> = {
  'رياض الأطفال': 'Kindergarten',
  'الابتدائية': 'Primary',
  'المتوسطة': 'Middle school',
  'الثانوية': 'High school',
  'قدرات': 'Qudurat',
  'تحصيلي': 'Tahsili',
};

type PickedFile = { name: string; uri: string; mimeType?: string | null };

type Props = {
  initial: CompletionValues;
  subjects: { id: string; name: string }[];
  certificates: ProfileCertificate[];
  saving: boolean;
  error: string | null;
  uploadingCertificate: boolean;
  certificateError: string | null;
  onSubmit: (values: CompletionValues) => void;
  onUploadCertificate: (name: string, file: PickedFile) => Promise<void>;
  onLogout: () => void;
  /** Local digits awaiting the SMS code; when set, the code step replaces the form. */
  awaitingCode?: string | null;
  onConfirmCode?: (code: string) => void;
  onCancelCode?: () => void;
};

export default function TeacherCompleteProfileScreen({ initial, subjects, certificates, saving, error, uploadingCertificate, certificateError, onSubmit, onUploadCertificate, onLogout, awaitingCode, onConfirmCode, onCancelCode }: Props) {
  const colors = useColors();
  const { t } = useAppPreferences();
  const [values, setValues] = React.useState<CompletionValues>(initial);
  const [localError, setLocalError] = React.useState<string | null>(null);
  const [certificateName, setCertificateName] = React.useState('');
  const [certificateFile, setCertificateFile] = React.useState<PickedFile | null>(null);
  const set = (patch: Partial<CompletionValues>) => { setValues((current) => ({ ...current, ...patch })); setLocalError(null); };

  // Phone signup already verified this number (saved at account creation).
  const phoneLocked = initial.phone.replace(/\D/g, '').length > 0;

  const pickCertificate = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];
        setCertificateFile({ name: asset.name, uri: asset.uri, mimeType: asset.mimeType });
        setLocalError(null);
      }
    } catch {
      setLocalError(t('تعذر اختيار الملف. حاول مرة أخرى.', 'Could not choose the file. Please try again.'));
    }
  };

  const uploadCertificate = async () => {
    if (uploadingCertificate) return;
    if (!certificateName.trim() || !certificateFile) { setLocalError(t('أدخل اسم الشهادة واختر ملفاً.', 'Enter the certificate name and choose a file.')); return; }
    try {
      await onUploadCertificate(certificateName.trim(), certificateFile);
      setCertificateName('');
      setCertificateFile(null);
    } catch {
      // The hook already set certificateError.
    }
  };

  const submit = () => {
    if (saving) return;
    const v = values;
    if (v.fullName.trim().length < 2) { setLocalError(t('أدخل اسمك الكامل', 'Enter your full name')); return; }
    if (!v.gender) { setLocalError(t('اختر معلم أو معلمة', 'Choose male or female teacher')); return; }
    if (!phoneLocked && !/^5\d{8}$/.test(v.phone.replace(/\D/g, ''))) { setLocalError(t('أدخل رقم جوال سعودي صحيح يبدأ بـ 5', 'Enter a valid Saudi mobile number starting with 5')); return; }
    if (!v.bio.trim()) { setLocalError(t('اكتب نبذة عن خبرتك التعليمية', 'Write a short bio about your teaching experience')); return; }
    if (!/^\d{1,2}$/.test(v.yearsExperience.trim())) { setLocalError(t('أدخل سنوات الخبرة رقماً', 'Enter years of experience as a number')); return; }
    if (!v.nationality.trim()) { setLocalError(t('أدخل الجنسية', 'Enter your nationality')); return; }
    if (!/^\d{1,2}:\d{2}$/.test(v.availableFrom.trim()) || !/^\d{1,2}:\d{2}$/.test(v.availableTo.trim())) { setLocalError(t('أدخل وقت التوفر بصيغة 08:00', 'Enter availability times like 08:00')); return; }
    if (v.availableDays.length === 0) { setLocalError(t('اختر أيام التوفر الأسبوعية', 'Choose your weekly availability days')); return; }
    if (!v.selectedSubject) { setLocalError(t('اختر التخصص', 'Choose your subject')); return; }
    if (v.teachingStages.length === 0) { setLocalError(t('اختر المراحل التي تدرّسها', 'Choose the stages you teach')); return; }
    if (!v.bankName.trim()) { setLocalError(t('أدخل اسم البنك', 'Enter the bank name')); return; }
    if (!v.iban.trim()) { setLocalError(t('أدخل رقم الآيبان (IBAN)', 'Enter the IBAN')); return; }
    if (!v.accountHolder.trim()) { setLocalError(t('أدخل اسم صاحب الحساب', 'Enter the account holder name')); return; }
    if (certificates.length === 0) { setLocalError(t('ارفع شهادة واحدة على الأقل', 'Upload at least one certificate')); return; }
    onSubmit({ ...v, phone: v.phone.replace(/\D/g, '') });
  };

  const chip = (key: string, label: string, active: boolean, onPress: () => void, testID: string) => (
    <Pressable key={key} testID={testID} onPress={onPress} style={({ pressed }) => [styles.chip, { backgroundColor: active ? colors.tealSoft : colors.muted, borderColor: active ? colors.teal : colors.border, borderWidth: active ? 1.5 : 1 }, pressed && styles.pressed]}>
      {active ? <Feather name="check" size={13} color={colors.teal} /> : null}
      <Text style={[styles.chipText, { color: active ? colors.primary : colors.mutedForeground }]}>{label}</Text>
    </Pressable>
  );

  const field = (testID: string, label: string, value: string, onChangeText: (v: string) => void, opts?: { placeholder?: string; multiline?: boolean; keyboardType?: 'default' | 'number-pad' | 'phone-pad' }) => (
    <View key={testID}>
      <Text style={[styles.label, { color: colors.foreground }]}>{label}</Text>
      <TextInput testID={testID} value={value} onChangeText={onChangeText} placeholder={opts?.placeholder} placeholderTextColor={colors.mutedForeground} textAlign="right" multiline={opts?.multiline} keyboardType={opts?.keyboardType} style={[styles.input, opts?.multiline && styles.textarea, { backgroundColor: colors.muted, borderColor: colors.border, color: colors.foreground }]} />
    </View>
  );

  const err = error ?? certificateError ?? localError;

  return (
    <View style={[styles.screen, { backgroundColor: colors.muted }]}>
      <View pointerEvents="none" style={[styles.blob, styles.blobTop, { backgroundColor: '#CFE9F2' }]} />
      <View pointerEvents="none" style={[styles.blob, styles.blobBottom, { backgroundColor: '#D4F0E3' }]} />
      <KeyboardAwareScrollViewCompat style={styles.scroll} contentContainerStyle={styles.content} bottomOffset={28} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={[styles.logoHalo, { backgroundColor: colors.card, borderColor: colors.muted }]}>
            <Image source={BRAND_ICON} style={styles.logo} />
          </View>
          <Text style={[styles.brand, { color: colors.teal }]}>{t('حساب معلم', 'Teacher account')}</Text>
          <Text style={[styles.title, { color: colors.primary }]}>{t('استكمال البيانات', 'Complete your details')}</Text>
          <Text style={[styles.body, { color: colors.mutedForeground }]}>{t('جميع الحقول إلزامية لإكمال حسابك قبل البدء في التدريس', 'All fields are required to finish your account before you start teaching')}</Text>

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
          {field('tg-name', t('الاسم الكامل', 'Full name'), values.fullName, (v) => set({ fullName: v }), { placeholder: t('الاسم الكامل', 'Full name') })}

          <Text style={[styles.label, { color: colors.foreground }]}>{t('أنت معلم أم معلمة؟ (إلزامي)', 'Are you a male or female teacher? (required)')}</Text>
          <View style={styles.chips}>
            {chip('female', t('معلمة', 'Female teacher'), values.gender === 'female', () => set({ gender: 'female' }), 'tg-gender-female')}
            {chip('male', t('معلم', 'Male teacher'), values.gender === 'male', () => set({ gender: 'male' }), 'tg-gender-male')}
          </View>

          <Text style={[styles.label, { color: colors.foreground }]}>{t('رقم الجوال', 'Phone number')}</Text>
          <View style={[styles.phoneRow, { backgroundColor: colors.muted, borderColor: colors.border }]}>
            <View style={[styles.cc, { backgroundColor: colors.card, borderRightColor: colors.border }]}><Text style={[styles.ccText, { color: colors.foreground }]}>+966</Text></View>
            <TextInput testID="tg-phone" editable={!phoneLocked} selectTextOnFocus={!phoneLocked} value={values.phone} onChangeText={(v) => set({ phone: v.replace(/[^\d\s]/g, '').slice(0, 12) })} placeholder="5X XXX XXXX" placeholderTextColor="#A9B4C2" keyboardType="phone-pad" style={[styles.phoneInput, { color: colors.foreground }]} />
          </View>
          {phoneLocked ? <Text style={[styles.phoneNote, { color: colors.mutedForeground }]}>{t('سجّلت بهذا الرقم وتم التحقق منه', 'You signed up with this verified number')}</Text> : null}

          {field('tg-bio', t('نبذة عنك وخبراتك', 'About you and your experience'), values.bio, (v) => set({ bio: v }), { multiline: true, placeholder: t('اكتب نبذة عن خبرتك التعليمية', 'Tell students about your teaching experience') })}
          {field('tg-years', t('سنوات الخبرة', 'Years of experience'), values.yearsExperience, (v) => set({ yearsExperience: v.replace(/\D/g, '').slice(0, 2) }), { keyboardType: 'number-pad' })}
          {field('tg-nationality', t('الجنسية', 'Nationality'), values.nationality, (v) => set({ nationality: v }))}

          <View style={styles.pair}>
            <View style={styles.half}>{field('tg-available-to', t('متاح إلى', 'Available until'), values.availableTo, (v) => set({ availableTo: v }), { placeholder: '20:00' })}</View>
            <View style={styles.half}>{field('tg-available-from', t('متاح من', 'Available from'), values.availableFrom, (v) => set({ availableFrom: v }), { placeholder: '08:00' })}</View>
          </View>

          <Text style={[styles.label, { color: colors.foreground }]}>{t('أيام التوفر الأسبوعية', 'Weekly availability')}</Text>
          <View style={styles.chips}>
            {WEEK_DAYS.map((day) => chip(day.key, t(day.ar, day.en), values.availableDays.includes(day.key), () => set({ availableDays: values.availableDays.includes(day.key) ? values.availableDays.filter((d) => d !== day.key) : [...values.availableDays, day.key] }), `tg-day-${day.key}`))}
          </View>

          <Text style={[styles.label, { color: colors.foreground }]}>{t('التخصص (اختر تخصصاً واحداً)', 'Subject (choose one)')}</Text>
          <View style={styles.chips}>
            {subjects.map((s) => chip(s.id, s.name, values.selectedSubject === s.id, () => set({ selectedSubject: values.selectedSubject === s.id ? null : s.id }), `tg-subject-${s.id}`))}
          </View>

          <Text style={[styles.label, { color: colors.foreground }]}>{t('المراحل التي تدرّسها', 'Stages you teach')}</Text>
          <View style={styles.chips}>
            {COMPLETION_STAGES.map((s) => chip(s, t(s, STAGE_EN[s] ?? s), values.teachingStages.includes(s), () => set({ teachingStages: values.teachingStages.includes(s) ? values.teachingStages.filter((x) => x !== s) : [...values.teachingStages, s] }), `tg-stage-${s}`))}
          </View>

          <Text style={[styles.section, { color: colors.primary }]}>{t('البيانات البنكية', 'Bank details')}</Text>
          {field('tg-bank-name', t('اسم البنك', 'Bank name'), values.bankName, (v) => set({ bankName: v }))}
          {field('tg-iban', t('رقم الآيبان (IBAN)', 'IBAN'), values.iban, (v) => set({ iban: v }), { placeholder: 'SA00 0000 0000 0000 0000 0000' })}
          {field('tg-account-holder', t('اسم صاحب الحساب', 'Account holder'), values.accountHolder, (v) => set({ accountHolder: v }))}
          <Text style={[styles.phoneNote, { color: colors.mutedForeground }]}>{t('تُستخدم هذه البيانات فقط عند معالجة الإدارة لطلبات السحب.', 'These details are only used when administration processes withdrawal requests.')}</Text>

          <Text style={[styles.section, { color: colors.primary }]}>{t('المؤهلات والشهادات', 'Qualifications and certificates')}</Text>
          {field('tg-certificate-name', t('اسم الشهادة', 'Certificate name'), certificateName, setCertificateName, { placeholder: t('مثال: بكالوريوس تربية', 'Example: Bachelor of Education') })}
          <Pressable testID="tg-pick-certificate" onPress={() => void pickCertificate()} style={[styles.outlineButton, { borderColor: colors.border }]}>
            <Feather name="paperclip" size={16} color={colors.teal} />
            <Text style={[styles.outlineText, { color: colors.foreground }]}>{certificateFile?.name ?? t('اختيار ملف الشهادة', 'Choose certificate file')}</Text>
          </Pressable>
          <Pressable testID="tg-upload-certificate" disabled={uploadingCertificate} onPress={() => void uploadCertificate()} style={[styles.uploadButton, { backgroundColor: uploadingCertificate ? colors.muted : colors.teal }]}>
            {uploadingCertificate ? <ActivityIndicator color={colors.primaryForeground} /> : <Text style={[styles.uploadText, { color: colors.primaryForeground }]}>{t('رفع الشهادة', 'Upload certificate')}</Text>}
          </Pressable>
          {certificates.map((certificate, index) => (
            <View key={String(certificate.id ?? index)} style={[styles.certificateRow, { borderColor: colors.border }]}>
              <Feather name="file-text" size={15} color={colors.teal} />
              <Text style={[styles.certificateName, { color: colors.foreground }]}>{String(certificate.name ?? t('شهادة', 'Certificate'))}</Text>
            </View>
          ))}

          <Pressable testID="tg-submit" onPress={submit} style={({ pressed }) => [styles.btnWrap, pressed && styles.pressed, { marginTop: 8 }]}>
            <LinearGradient colors={[colors.primary, '#1F5AA8', colors.teal]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.btn}>
              <Text style={[styles.btnText, { color: colors.primaryForeground }]}>{saving ? t('جارٍ الحفظ...', 'Saving…') : t('حفظ والمتابعة', 'Save and continue')}</Text>
              <Text style={[styles.btnArrow, { color: colors.primaryForeground }]}>←</Text>
            </LinearGradient>
          </Pressable>
          {err ? <Text style={[styles.error, { color: colors.destructive }]}>{err}</Text> : null}
          </>
          )}
          <Pressable testID="tg-logout" onPress={onLogout} style={styles.logout}>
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
  section: { fontSize: 14, fontFamily: 'Inter_700Bold', textAlign: 'right', writingDirection: 'rtl', marginTop: 6, marginBottom: 10 },
  label: { fontSize: 11, fontFamily: 'Inter_600SemiBold', textAlign: 'right', writingDirection: 'rtl', marginBottom: 7 },
  input: { minHeight: 54, borderRadius: 16, borderWidth: 1, paddingHorizontal: 16, fontSize: 13, fontFamily: 'Inter_400Regular', writingDirection: 'rtl', marginBottom: 14 },
  textarea: { minHeight: 96, paddingTop: 14, textAlignVertical: 'top' },
  pair: { flexDirection: 'row-reverse', gap: 10 },
  half: { flex: 1 },
  phoneRow: { flexDirection: 'row', height: 56, borderRadius: 16, borderWidth: 1, overflow: 'hidden', marginBottom: 14 },
  cc: { paddingHorizontal: 14, justifyContent: 'center', borderRightWidth: 1 },
  ccText: { fontSize: 15, fontFamily: 'Inter_700Bold' },
  phoneNote: { fontSize: 12, marginTop: -8, marginBottom: 12, textAlign: 'right', fontFamily: 'Inter_400Regular' },
  phoneInput: { flex: 1, paddingHorizontal: 14, fontSize: 19, letterSpacing: 1.5, fontFamily: 'Inter_600SemiBold', textAlign: 'left' },
  chips: { flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 14, height: 40, borderRadius: 14 },
  chipText: { fontSize: 12, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  outlineButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 48, borderRadius: 14, borderWidth: 1, marginBottom: 10 },
  outlineText: { fontSize: 12, fontFamily: 'Inter_600SemiBold' },
  uploadButton: { height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  uploadText: { fontSize: 13, fontFamily: 'Inter_700Bold' },
  certificateRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 8 },
  certificateName: { fontSize: 12, fontFamily: 'Inter_600SemiBold', writingDirection: 'rtl' },
  btnWrap: { borderRadius: 16, shadowColor: '#173E8C', shadowOpacity: 0.28, shadowRadius: 12, shadowOffset: { width: 0, height: 10 }, elevation: 5 },
  btn: { height: 56, borderRadius: 16, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'center', gap: 10 },
  btnText: { fontSize: 15, fontFamily: 'Inter_700Bold' },
  btnArrow: { fontSize: 16, fontFamily: 'Inter_700Bold' },
  pressed: { opacity: 0.85 },
  error: { fontSize: 12, lineHeight: 19, fontFamily: 'Inter_500Medium', textAlign: 'center', writingDirection: 'rtl', marginTop: 12 },
  logout: { alignItems: 'center', marginTop: 14, paddingVertical: 6 },
  logoutText: { fontSize: 12, fontFamily: 'Inter_500Medium', writingDirection: 'rtl' },
});
