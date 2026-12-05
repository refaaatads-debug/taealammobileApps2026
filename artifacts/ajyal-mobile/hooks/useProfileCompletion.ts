import React from 'react';
import { supabase } from '@/lib/supabase';
import { loadProfileData, saveProfileData, type ProfileData, type ProfileDataClient, type ProfileRole } from '@/lib/profilePersistence';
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
 * - teacher: full name and male/female (the profile tab already marks gender
 *   as required and the existing teacher gate checks it)
 */
export function isProfileIncomplete(role: ProfileRole, data: Pick<ProfileData, 'fullName' | 'phone' | 'studentStage' | 'gender'>): boolean {
  const nameOk = data.fullName.trim().length >= 2;
  if (role === 'teacher') return !nameOk || (data.gender !== 'male' && data.gender !== 'female');
  return !nameOk || data.phone.trim().length < 8 || data.studentStage.trim().length === 0;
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
  } : null;

  const persist = React.useCallback(async (values: CompletionValues) => {
    if (!role || !userId || !state.data || !supabase) return;
    await saveProfileData(supabase as unknown as ProfileDataClient, userId, role, state.data.teacherProfileId, {
      ...state.data,
      fullName: values.fullName.trim(),
      phone: role === 'student' ? `966${values.phone}` : state.data.phone,
      studentStage: role === 'student' ? values.studentStage : state.data.studentStage,
      gender: role === 'teacher' ? values.gender : state.data.gender,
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
      const phoneLocked = role === 'student' && localPhone(state.data.phone).length > 0;
      if (role === 'student' && !phoneLocked) {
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

  return { status: state.status, initial, saving, error, submit, awaitingCode, confirm, cancelCode };
}
