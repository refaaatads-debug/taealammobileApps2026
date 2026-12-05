import React from 'react';
import { supabase } from '@/lib/supabase';
import { loadProfileData, saveProfileData, uploadTeacherCertificate, type ProfileCertificate, type ProfileData, type ProfileDataClient, type ProfileRole } from '@/lib/profilePersistence';
import {
  confirmPhoneChange,
  currentAuthPhoneLocal,
  isDuplicatePhoneError,
  startPhoneChangeVerification,
  type PhoneAuthClient,
} from '@/lib/phoneChangeVerification';
import type { CompletionValues } from '@/components/CompleteProfileScreen';

const NEW_ACCOUNT_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Required fields come from what the app and the backend already treat as a
 * complete profile:
 * - student: full name, phone, school stage (same check as the existing
 *   student gate in app/_layout.tsx and the website's complete-profile page)
 * - teacher: every teacher-profile field the platform defines (the same set
 *   the profile tab edits and guard_teacher_admin_fields allows teachers to
 *   write), plus one subject and at least one uploaded certificate.
 */
export function isProfileIncomplete(role: ProfileRole, data: ProfileData): boolean {
  const nameOk = data.fullName.trim().length >= 2;
  if (role === 'teacher') {
    return !nameOk
      || (data.gender !== 'male' && data.gender !== 'female')
      || isTeacherDataIncomplete(data);
  }
  return !nameOk || data.phone.trim().length < 8 || data.studentStage.trim().length === 0;
}

/** All teacher fields are required before the account opens. */
export function isTeacherDataIncomplete(data: ProfileData): boolean {
  return data.phone.trim().length < 8
    || !data.bio.trim()
    || !data.yearsExperience.trim()
    || !data.nationality.trim()
    || !data.availableFrom.trim()
    || !data.availableTo.trim()
    || data.availableDays.length === 0
    || !data.selectedSubject
    || data.teachingStages.length === 0
    || !data.bankName.trim()
    || !data.iban.trim()
    || !data.accountHolder.trim()
    || data.certificates.length === 0;
}

function localPhone(value: string): string {
  const digits = value.replace(/\D/g, '').replace(/^0+/, '');
  return (digits.startsWith('966') ? digits.slice(3) : digits).replace(/^0+/, '');
}

type State = {
  status: 'idle' | 'checking' | 'complete' | 'incomplete';
  data: ProfileData | null;
};

/** Gate for brand-new accounts only (created in the last 3 days). */
export function useProfileCompletion(role: ProfileRole | null, userId: string | undefined, enabled: boolean) {
  const [state, setState] = React.useState<State>({ status: 'idle', data: null });
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Local digits awaiting the SMS code, and the form values to save after it verifies.
  const [awaitingCode, setAwaitingCode] = React.useState<string | null>(null);
  const pendingRef = React.useRef<CompletionValues | null>(null);
  const [certificates, setCertificates] = React.useState<ProfileCertificate[]>([]);
  const [uploadingCertificate, setUploadingCertificate] = React.useState(false);
  const [certificateError, setCertificateError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!enabled || !role || !userId || !supabase) { setState({ status: 'idle', data: null }); return undefined; }
    let alive = true;
    setState((current) => (current.status === 'complete' ? current : { status: 'checking', data: null }));
    void (async () => {
      try {
        const { data: sessionData } = await supabase!.auth.getSession();
        const created = Date.parse(sessionData.session?.user?.created_at ?? '');
        const isNew = Number.isFinite(created) && Date.now() - created < NEW_ACCOUNT_WINDOW_MS;
        if (!isNew) { if (alive) setState({ status: 'complete', data: null }); return; }
        const data = await loadProfileData(supabase as unknown as ProfileDataClient, userId, role);
        if (!alive) return;
        setCertificates(data.certificates);
        setState({ status: isProfileIncomplete(role, data) ? 'incomplete' : 'complete', data });
      } catch {
        // A failed check never blocks the app; the existing gates still apply.
        if (alive) setState({ status: 'complete', data: null });
      }
    })();
    return () => { alive = false; };
  }, [enabled, role, userId]);

  const initial: CompletionValues | null = state.data ? {
    fullName: state.data.fullName,
    phone: localPhone(state.data.phone),
    studentStage: state.data.studentStage,
    gender: state.data.gender,
    selectedSubject: state.data.selectedSubject,
    teachingStages: state.data.teachingStages,
    bio: state.data.bio,
    yearsExperience: state.data.yearsExperience,
    nationality: state.data.nationality,
    availableFrom: state.data.availableFrom,
    availableTo: state.data.availableTo,
    availableDays: state.data.availableDays,
    bankName: state.data.bankName,
    iban: state.data.iban,
    accountHolder: state.data.accountHolder,
  } : null;

  const persist = React.useCallback(async (values: CompletionValues) => {
    if (!role || !userId || !state.data || !supabase) return;
    const phoneLocked = localPhone(state.data.phone).length > 0;
    await saveProfileData(supabase as unknown as ProfileDataClient, userId, role, state.data.teacherProfileId, {
      ...state.data,
      fullName: values.fullName.trim(),
      phone: phoneLocked ? state.data.phone : `966${values.phone}`,
      studentStage: role === 'student' ? values.studentStage : state.data.studentStage,
      gender: role === 'teacher' ? values.gender : state.data.gender,
      ...(role === 'teacher' ? {
        bio: values.bio,
        yearsExperience: values.yearsExperience,
        nationality: values.nationality,
        availableFrom: values.availableFrom,
        availableTo: values.availableTo,
        availableDays: values.availableDays,
        bankName: values.bankName,
        iban: values.iban,
        accountHolder: values.accountHolder,
        teachingStages: values.teachingStages,
        selectedSubject: values.selectedSubject,
      } : {}),
    });
    setState({ status: 'complete', data: state.data });
  }, [role, userId, state.data]);

  const submit = React.useCallback(async (values: CompletionValues) => {
    if (!role || !userId || !state.data || !supabase) return;
    setSaving(true);
    setError(null);
    try {
      // A phone the account does not already use must prove itself by SMS code
      // before it is saved, so the verified number becomes the login phone.
      const phoneLocked = localPhone(state.data.phone).length > 0;
      if (!phoneLocked) {
        const authLocal = await currentAuthPhoneLocal(supabase as unknown as PhoneAuthClient);
        if (authLocal !== values.phone) {
          await startPhoneChangeVerification(supabase as unknown as PhoneAuthClient, values.phone);
          pendingRef.current = values;
          setAwaitingCode(values.phone);
          return;
        }
      }
      await persist(values);
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      setError(isDuplicatePhoneError(message) || /23505/i.test(message) ? 'رقم الجوال مسجل في حساب آخر' : 'تعذر حفظ البيانات. حاول مرة أخرى.');
    } finally {
      setSaving(false);
    }
  }, [role, userId, state.data, persist]);

  const confirm = React.useCallback(async (code: string) => {
    const phoneLocal = awaitingCode;
    const values = pendingRef.current;
    if (!phoneLocal || !values || !supabase) return;
    setSaving(true);
    setError(null);
    try {
      await confirmPhoneChange(supabase as unknown as PhoneAuthClient, phoneLocal, code);
      await persist(values);
      pendingRef.current = null;
      setAwaitingCode(null);
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      setError(
        isDuplicatePhoneError(message)
          ? 'رقم الجوال مسجل في حساب آخر'
          : /invalid|expired|token|otp/i.test(message)
            ? 'الرمز غير صحيح أو منتهي. أعد المحاولة.'
            : 'تعذر التحقق من الرمز. حاول مرة أخرى.',
      );
    } finally {
      setSaving(false);
    }
  }, [awaitingCode, persist]);

  const cancelCode = React.useCallback(() => {
    pendingRef.current = null;
    setAwaitingCode(null);
    setError(null);
  }, []);

  /** Pick-then-upload a teacher certificate; the gate requires at least one. */
  const uploadCertificate = React.useCallback(async (name: string, file: { name: string; uri: string; mimeType?: string | null }) => {
    if (!userId || !supabase) return;
    setUploadingCertificate(true);
    setCertificateError(null);
    try {
      const bytes = await (await fetch(file.uri)).arrayBuffer();
      const refreshed = await uploadTeacherCertificate(
        supabase as unknown as ProfileDataClient,
        userId,
        name,
        file.name,
        file.mimeType,
        bytes,
      );
      setCertificates(refreshed);
    } catch {
      setCertificateError('تعذر رفع الشهادة. احتفظنا بالاسم والملف؛ أعد المحاولة.');
      throw new Error('certificate-upload-failed');
    } finally {
      setUploadingCertificate(false);
    }
  }, [userId]);

  return {
    status: state.status,
    initial,
    subjects: state.data?.subjects ?? [],
    certificates,
    saving,
    error,
    submit,
    awaitingCode,
    confirm,
    cancelCode,
    uploadCertificate,
    uploadingCertificate,
    certificateError,
  };
}
