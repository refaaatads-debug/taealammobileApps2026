import React from 'react';
import { supabase } from '@/lib/supabase';

export type TeacherApprovalStatus = 'loading' | 'approved' | 'pending' | 'rejected' | 'not-teacher';

const REFRESH_INTERVAL_MS = 30_000;

/**
 * Teachers wait for admin approval after completing their data. Until the
 * admin approves, the app stays on the waiting screen. A failed read never
 * locks the app (same fail-open rule as the profile-completion gate), but a
 * confirmed unapproved or missing teacher row always blocks.
 */
export function useTeacherApproval(
  role: 'student' | 'teacher' | null,
  userId: string | undefined,
  enabled: boolean,
): { status: TeacherApprovalStatus } {
  const [status, setStatus] = React.useState<TeacherApprovalStatus>(role === 'teacher' ? 'loading' : 'not-teacher');

  React.useEffect(() => {
    if (!enabled || role !== 'teacher' || !userId || !supabase) {
      setStatus(role === 'teacher' && enabled ? 'loading' : 'not-teacher');
      return undefined;
    }
    let alive = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    const check = async () => {
      try {
        const { data, error } = await supabase!
          .from('teacher_profiles')
          .select('is_approved, approval_status')
          .eq('user_id', userId)
          .maybeSingle();
        if (!alive) return;
        if (error) return; // transient failure: keep the last known state
        if (!data) { setStatus('pending'); return; }
        const row = data as { is_approved?: boolean | null; approval_status?: string | null };
        setStatus(row.is_approved ? 'approved' : row.approval_status === 'rejected' ? 'rejected' : 'pending');
      } catch {
        // Network errors keep the current state; the next interval retries.
      }
    };
    void check();
    timer = setInterval(() => { void check(); }, REFRESH_INTERVAL_MS);
    return () => { alive = false; if (timer) clearInterval(timer); };
  }, [enabled, role, userId]);

  return { status };
}
