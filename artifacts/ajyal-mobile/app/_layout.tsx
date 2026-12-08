import '@/lib/sentry';
import React, { useEffect } from 'react';
import * as AppleAuthentication from 'expo-apple-authentication';
import { Alert, Animated, AppState, Easing, Image, Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions, type TextInputProps } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Feather } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { QueryClientProvider } from '@tanstack/react-query';
import { clearPersistedQueryCache, queryClient, setPersistUser, startQueryPersistence, wireFocusManager } from '@/lib/queryClient';
import { clearChatListSnapshot } from '@/lib/chatListCache';
import { clearCachedThreads } from '@/lib/chatThreadCache';
import { startRealtimeKeeper } from '@/lib/realtimeKeeper';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useOwnPresence } from '@/lib/presence';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { Cairo_400Regular, Cairo_500Medium, Cairo_600SemiBold, Cairo_700Bold } from '@expo-google-fonts/cairo';
import { loadAsync } from 'expo-font';
import { Stack, router, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import * as Notifications from 'expo-notifications';
import { AjyalProvider, useAjyal } from '@/hooks/useAjyal';
import CompleteProfileScreen from '@/components/CompleteProfileScreen';
import TeacherCompleteProfileScreen from '@/components/TeacherCompleteProfileScreen';
import TeacherPendingApprovalScreen from '@/components/TeacherPendingApprovalScreen';
import { useProfileCompletion } from '@/hooks/useProfileCompletion';
import { useTeacherApproval } from '@/hooks/useTeacherApproval';
import { setAuthRecoveryHandler, setAuthTokenGetter, setBaseUrl } from '@workspace/api-client-react';
import { AuthProvider, getAuthToken, useAuth } from '@/lib/auth';
import { recoverSupabaseSessionAfter401 } from '@/lib/authSessionRecovery';
import { profileUiTestMode, supabase } from '@/lib/supabase';
import { useColors } from '@/hooks/useColors';
import { InternalCallProvider } from '@/contexts/InternalCallContext';
import { IncomingCallOverlay } from '@/components/IncomingCallOverlay';
import { enforceAvailableUpdate, fetchUpdateInBackground } from '@/lib/appUpdates';
import { installGlobalErrorReporting, reportError } from '@/lib/errorReporting';
import { startNetworkMonitor } from '@/lib/networkStatus';
import { OfflineBanner } from '@/components/OfflineBanner';
import { BRAND_ICON } from '@/components/AjyalUI';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import { AppPreferencesProvider, useAppPreferences } from '@/contexts/AppPreferencesContext';
import { StatusBar } from 'expo-status-bar';
import { clearRememberedLogin } from '@/lib/rememberedLogin';
import { shouldAutoOpenStartedSession } from '@/lib/liveSessionRoute';
import OnboardingScreen from '@/components/OnboardingScreen';
import TeacherReviewAccessScreen from '@/components/TeacherReviewAccessScreen';
import { shouldRenderSignInForm } from '@/lib/authBootstrap';
import PhoneAuthScreen from '@/components/PhoneAuthScreen';

SplashScreen.preventAutoHideAsync();

const BRAND_STAR = require('@/assets/images/ajyal-star.png');

const BOOT_TRACK_W = 118;
const BOOT_SEG_W = 47;

/** Indeterminate progress bar for the boot loading screen (approved design:
 * green segment sliding along a light track). */
function BootProgressBar(): React.ReactElement {
  const anim = React.useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(anim, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [anim]);
  const translateX = anim.interpolate({ inputRange: [0, 1], outputRange: [-BOOT_SEG_W, BOOT_TRACK_W] });
  return (
    <View style={styles.bootTrack}>
      <Animated.View style={[styles.bootSegment, { transform: [{ translateX }] }]} />
    </View>
  );
}


wireFocusManager();
startRealtimeKeeper();
installGlobalErrorReporting();
startNetworkMonitor();

const APP_FONT_MAP = {
  Inter_400Regular: Cairo_400Regular,
  Inter_500Medium: Cairo_500Medium,
  Inter_600SemiBold: Cairo_600SemiBold,
  Inter_700Bold: Cairo_700Bold,
};
const appFontsReady = loadAsync(APP_FONT_MAP)
  .then(() => true)
  .catch((error) => {
    console.warn('[fonts] Could not preload app fonts:', error);
    return false;
  });
// The API is hosted outside Replit. EXPO_PUBLIC_DOMAIN remains the Expo
// preview/packager domain, so it must not be used as the mobile API origin.
// Fallback to the production API host so a build/update published without the
// EXPO_PUBLIC_API_DOMAIN variable still reaches the API instead of using relative URLs.
const apiDomain = process.env.EXPO_PUBLIC_API_DOMAIN || "api.ajyalalmaerifa.com";
if (apiDomain) setBaseUrl(`https://${apiDomain}`);
setAuthTokenGetter(getAuthToken);
setAuthRecoveryHandler(recoverSupabaseSessionAfter401);

const PUBLIC_PATHS = new Set([
  '/privacy',
  '/terms',
  '/auth/callback',
  '/forgot-password',
  '/reset-password',
  '/payment-success',
]);
if (profileUiTestMode) PUBLIC_PATHS.add('/profile-test');
const ONBOARDING_COMPLETED_KEY = 'ajyal.onboarding.completed.v1';
const TEACHER_REVIEW_ALLOWED_PATHS = new Set([
  '/profile',
  '/(tabs)/profile',
  '/support',
  '/help-center',
  '/settings',
  '/privacy',
  '/terms',
]);

function RootLayoutNav() {
  const colors = useColors();
  const { isLoading: authLoading, isAuthenticated, isPasswordRecovery, sessionExpired, login, sendPhoneOtp, verifyPhoneOtp, loginWithGoogle, loginWithApple, retrySessionRestore, user } = useAuth();
  const { profile, role, roleResolved, profileError, retryProfile, logout: logoutAjyal, isLoading: profileLoading } = useAjyal();
  const completion = useProfileCompletion(
    role === 'student' || role === 'teacher' ? role : null,
    user?.id,
    Boolean(isAuthenticated && profile && roleResolved && !profile?.isBanned),
  );
  const teacherApproval = useTeacherApproval(
    role === 'teacher' ? 'teacher' : null,
    user?.id,
    Boolean(isAuthenticated && profile && roleResolved && !profile?.isBanned),
  );
  const { t } = useAppPreferences();
  const pathname = usePathname();
  const pathnameRef = React.useRef(pathname);
  pathnameRef.current = pathname;
  const { width: viewportWidth } = useWindowDimensions();
  const [authMode, setAuthMode] = React.useState<'login' | 'signup'>('login');
  const [signupRole, setSignupRole] = React.useState<'student' | 'teacher'>('student');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [fullName, setFullName] = React.useState('');
  // Phone sign-in is the default. The email form stays reachable through a
  // hidden gesture (7 taps on the logo) for store review accounts.
  const [showEmailAccess, setShowEmailAccess] = React.useState(false);
  const [showPassword, setShowPassword] = React.useState(false);
  const [authSubmitting, setAuthSubmitting] = React.useState(false);
  const [authError, setAuthError] = React.useState<string | null>(null);
  const [bootstrapTimedOut, setBootstrapTimedOut] = React.useState(false);
  const [onboardingResolved, setOnboardingResolved] = React.useState(false);
  const [showOnboarding, setShowOnboarding] = React.useState(false);
  const autoOpenedSessionIds = React.useRef(new Set<string>());
  useEffect(() => {
    // Remove credentials saved by older releases. Session persistence is
    // handled by Supabase and must never depend on a stored password.
    void clearRememberedLogin();
  }, []);

  useEffect(() => {
    let mounted = true;
    void AsyncStorage.getItem(ONBOARDING_COMPLETED_KEY)
      .then((completed) => {
        if (!mounted) return;
        setShowOnboarding(completed !== '1');
        setOnboardingResolved(true);
      })
      .catch((error) => {
        if (!mounted) return;
        console.warn('[onboarding] Could not read completion state:', error instanceof Error ? error.message : error);
        setShowOnboarding(true);
        setOnboardingResolved(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Ask for the notifications permission with the direct system prompt on app
  // open (once per launch) instead of the old first-launch onboarding card.
  const notificationsPromptedRef = React.useRef(false);
  useEffect(() => {
    if (notificationsPromptedRef.current) return undefined;
    if (Platform.OS !== 'android') return undefined;
    notificationsPromptedRef.current = true;
    void Notifications.getPermissionsAsync()
      .then((current) => {
        if (!current.granted && current.canAskAgain !== false) {
          return Notifications.requestPermissionsAsync();
        }
        return undefined;
      })
      .catch(() => undefined);
    return undefined;
  }, []);

  useEffect(() => startQueryPersistence(), []);
  useOwnPresence(user?.id ?? null);
  useEffect(() => {
    setPersistUser(user?.id ?? null);
    if (!authLoading && !user) {
      void clearPersistedQueryCache();
      clearChatListSnapshot();
      clearCachedThreads();
    }
  }, [authLoading, user]);

  const bootstrapLoading = authLoading || (isAuthenticated && profileLoading);
  const homeReady = Boolean(
    isAuthenticated &&
    !authLoading &&
    !profileLoading &&
    profile &&
    roleResolved &&
    !profile.isBanned &&
    (profile.role === "student" || (profile.role === "teacher" && profile.teacherApproved === true)),
  );
  const homeNavigationAttempted = React.useRef(false);
  useEffect(() => {
    if (!bootstrapLoading) {
      setBootstrapTimedOut(false);
      return;
    }
    // Session restore keeps the short limit. The profile and role fetch runs several
    // sequential queries on a slow server, so it gets a longer wait before the
    // error screen appears. The screen still clears by itself when the data lands.
    const timeout = setTimeout(() => setBootstrapTimedOut(true), authLoading ? 12_000 : 35_000);
    return () => clearTimeout(timeout);
  }, [bootstrapLoading, authLoading]);
  useEffect(() => {
    if (!isAuthenticated) {
      homeNavigationAttempted.current = false;
      return;
    }
    if (isPasswordRecovery) {
      homeNavigationAttempted.current = false;
      if (pathname !== "/reset-password") {
        const timeout = setTimeout(() => router.replace("/reset-password"), 0);
        return () => clearTimeout(timeout);
      }
      return;
    }
    if (!homeReady || homeNavigationAttempted.current) return;
    homeNavigationAttempted.current = true;
    const isAuthEntryPath = pathname === "/" || pathname === "/(tabs)" || pathname === "/forgot-password";
    if (isAuthEntryPath && pathname !== "/") {
      const timeout = setTimeout(() => router.replace("/"), 0);
      return () => clearTimeout(timeout);
    }
  }, [homeReady, isAuthenticated, isPasswordRecovery, pathname]);

  // Server enforces profile completion (name, phone, stage) for subscribing
  // and booking; send incomplete students to the profile tab instead of
  // letting them hit PROFILE_INCOMPLETE errors.
  const PROFILE_GATE_PATHS = ['/profile', '/settings', '/support', '/live-session', '/reset-password'];
  // The gates below redirect at most once per app launch (per signed-in user)
  // and explain why. They used to re-run on every navigation, which silently
  // bounced the user back to the profile tab each time they tapped another tab.
  const profileGateShownRef = React.useRef(false);
  useEffect(() => { profileGateShownRef.current = false; }, [user?.id]);
  useEffect(() => {
    if (!isAuthenticated || authLoading || profileLoading || !roleResolved) return;
    if (role !== 'student') return;
    if (profileGateShownRef.current) return;
    if (PROFILE_GATE_PATHS.some((allowed) => pathnameRef.current.startsWith(allowed))) return;
    const client = supabase;
    const userId = user?.id;
    if (!client || !userId) return;
    let mounted = true;
    void client
      .from('profiles')
      .select('full_name, phone, teaching_stage')
      .eq('user_id', userId)
      .maybeSingle()
      .then(({ data }) => {
        if (!mounted) return;
        const complete = Boolean(
          data &&
          String(data.full_name ?? '').trim().length >= 2 &&
          String(data.phone ?? '').trim().length >= 8 &&
          String((data as { teaching_stage?: string | null }).teaching_stage ?? '').trim().length > 0,
        );
        if (complete || profileGateShownRef.current) return;
        profileGateShownRef.current = true;
        Alert.alert(
          t('أكمل بياناتك', 'Complete your details'),
          t('أضف اسمك ورقم جوالك والمرحلة الدراسية من صفحة حسابي لتتمكن من الحجز والاشتراك.', 'Add your name, phone number and school stage in your profile to book and subscribe.'),
        );
        router.replace('/(tabs)/profile' as never);
      });
    return () => {
      mounted = false;
    };
  }, [isAuthenticated, authLoading, profileLoading, roleResolved, role, user?.id]);

  // Teachers must state male/female teacher once; send them to the profile
  // tab until it is set. A query error (e.g. column not live yet) never gates.
  useEffect(() => {
    if (!isAuthenticated || authLoading || profileLoading || !roleResolved) return;
    if (role !== 'teacher') return;
    if (profileGateShownRef.current) return;
    if (PROFILE_GATE_PATHS.some((allowed) => pathnameRef.current.startsWith(allowed))) return;
    const client = supabase;
    const userId = user?.id;
    if (!client || !userId) return;
    let mounted = true;
    void client
      .from('profiles')
      .select('gender')
      .eq('user_id', userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!mounted || error || !data) return;
        const value = (data as { gender?: string | null }).gender;
        if ((value === 'male' || value === 'female') || profileGateShownRef.current) return;
        profileGateShownRef.current = true;
        Alert.alert(
          t('حدد نوع المعلم', 'Choose teacher type'),
          t('من فضلك اختر "معلم" أو "معلمة" في صفحة حسابي ثم احفظ. هذا مطلوب لاستخدام التطبيق.', 'Please choose male or female teacher in your profile and save. It is required to use the app.'),
        );
        router.replace('/(tabs)/profile' as never);
      });
    return () => {
      mounted = false;
    };
  }, [isAuthenticated, authLoading, profileLoading, roleResolved, role, user?.id]);

  // Keep this listener at the app shell level so a student is not required to
  // remain on the bookings tab while waiting for the teacher to start from the
  // computer. The booking status and sessions.started_at lifecycle row are
  // both supported because different teacher clients can publish either
  // update first.
  useEffect(() => {
    const client = supabase;
    if (!client || !homeReady || !profile?.id || role !== 'student') return undefined;
    let mounted = true;
    const openStartedBooking = (bookingId: string) => {
      if (!mounted || pathnameRef.current === '/live-session' || autoOpenedSessionIds.current.has(bookingId)) return;
      autoOpenedSessionIds.current.add(bookingId);
      router.replace({ pathname: '/live-session', params: { booking: bookingId } });
    };

    const loadActiveSessions = async () => {
      const { data: lifecycleRows } = await client
        .from('sessions')
        .select('booking_id, started_at, ended_at')
        .not('started_at', 'is', null)
        .is('ended_at', null);
      if (!mounted) return;
      const lifecycleBookingIds = [...new Set((lifecycleRows ?? [])
        .filter((row) => typeof row.booking_id === 'string' && typeof row.started_at === 'string' && !row.ended_at)
        .map((row) => row.booking_id as string))];
      if (lifecycleBookingIds.length) {
        const { data: ownedLifecycleBookings } = await client
          .from('bookings')
          .select('id, status, session_status, delivery_mode')
          .eq('student_id', profile.id)
          .in('id', lifecycleBookingIds);
        for (const row of ownedLifecycleBookings ?? []) {
          if (typeof row.id === 'string' && shouldAutoOpenStartedSession(row.id, row.status, row.session_status, row.delivery_mode)) {
            openStartedBooking(row.id);
          }
        }
      }

      const { data } = await client
        .from('bookings')
        .select('id, status, session_status, delivery_mode, scheduled_at, created_at')
        .eq('student_id', profile.id)
        .in('session_status', ['waiting_acceptance', 'in_progress']);
      if (!mounted) return;
      for (const row of data ?? []) {
        const bookingId = String(row.id);
        if (row.session_status === 'waiting_acceptance') {
          continue;
        }
        if (shouldAutoOpenStartedSession(bookingId, row.status, row.session_status, row.delivery_mode)) {
          openStartedBooking(bookingId);
        }
      }
    };

    void loadActiveSessions();
    // Safety net only: realtime below is the primary trigger.
    const fallbackTimer = setInterval(() => void loadActiveSessions(), 45_000);
    const channel = client
      .channel(`mobile-session-start-${profile.id}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'bookings',
        filter: `student_id=eq.${profile.id}`,
      }, (payload) => {
        const updated = payload.new as {
          id?: unknown;
          status?: unknown;
          session_status?: unknown;
          delivery_mode?: unknown;
          scheduled_at?: unknown;
          created_at?: unknown;
        };
        const bookingId = typeof updated.id === 'string' ? updated.id : null;
        if (!bookingId) return;
        if (updated.session_status === 'waiting_acceptance') {
          return;
        }
        if (updated.session_status !== 'in_progress'
          || !shouldAutoOpenStartedSession(bookingId, updated.status, updated.session_status, updated.delivery_mode)) {
          return;
        }
        openStartedBooking(bookingId);
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'sessions',
      }, (payload) => {
        const updated = payload.new as {
          booking_id?: unknown;
          started_at?: unknown;
          ended_at?: unknown;
        };
        const bookingId = typeof updated.booking_id === 'string' ? updated.booking_id : null;
        if (!bookingId || typeof updated.started_at !== 'string' || updated.ended_at) return;
        void client
          .from('bookings')
          .select('id, status, session_status, delivery_mode')
          .eq('id', bookingId)
          .eq('student_id', profile.id)
          .maybeSingle()
          .then(({ data }) => {
            if (data?.id && typeof data.id === 'string'
              && shouldAutoOpenStartedSession(data.id, data.status, data.session_status, data.delivery_mode)) {
              openStartedBooking(data.id);
            }
          });
      })
      .subscribe();

    return () => {
      mounted = false;
      clearInterval(fallbackTimer);
      void client.removeChannel(channel);
    };
  }, [homeReady, profile?.id, role]);

  const isPublicRoute = PUBLIC_PATHS.has(pathname);
  let overlay: React.ReactNode = null;

  if (!isPasswordRecovery && bootstrapLoading && !bootstrapTimedOut) {
    overlay = (
      <View style={[styles.loadingScreen, { backgroundColor: colors.background }]}>
        <View style={styles.bootCluster}>
          <Image source={BRAND_STAR} style={styles.bootStar} resizeMode="contain" />
          <Text style={[styles.bootTitle, { color: colors.primary }]}>{t('جاري تحميل بياناتك', 'Loading your data')}</Text>
          <Text style={[styles.bootTagline, { color: colors.mutedForeground }]}>{t('رحلة تعليمية ممتعة', 'A joyful learning journey')}</Text>
          <BootProgressBar />
        </View>
      </View>
    );
  }
  if (!isPasswordRecovery && bootstrapTimedOut) {
    overlay = (
      <AccessStateScreen
        title={authLoading ? t("تعذر استعادة الجلسة", "Couldn't restore your session") : t("تعذر تحميل ملف الحساب", "Couldn't load your account")}
        body={authLoading
          ? t("استغرقت استعادة الجلسة وقتاً أطول من المتوقع. أعد المحاولة؛ لن يتم تسجيل الخروج تلقائياً.", "Restoring your session is taking longer than expected. Retry; you won't be signed out automatically.")
          : t("تم تسجيل الدخول، لكن لم تصل بيانات الملف والصلاحيات من المنصة. تحقق من الاتصال ثم أعد المحاولة.", "You are signed in, but your profile and permissions did not arrive. Check your connection and try again.")}
        actionLabel={t("إعادة المحاولة", "Try again")}
        onAction={() => {
          if (authLoading) {
            void retrySessionRestore().catch((error) => {
              console.warn("[auth] Session restore retry failed:", error instanceof Error ? error.message : error);
            });
            return;
          }
          void retryProfile();
        }}
        colors={colors}
      />
    );
  }
  if (!isPasswordRecovery && isAuthenticated && !profileLoading && !profile) {
    overlay = (
      <View style={[styles.authScreen, { backgroundColor: colors.background }]}>
        <View style={[styles.loadingLogo, { backgroundColor: colors.primary }]}>
          <Image source={BRAND_ICON} style={styles.logoImage} />
        </View>
        <Text style={[styles.authErrorTitle, { color: colors.foreground }]}>{t("تعذر التحقق من حسابك", "We couldn't verify your account")}</Text>
        <Text style={[styles.authErrorText, { color: colors.mutedForeground }]}>
          {t("لم يتم العثور على ملف أو دور مؤكد في منصة أجيال المعرفة. لن نفتح واجهة الطالب تلقائياً.", "No confirmed profile or role was found in Ajyal Knowledge. We won't open the student area automatically.")}
        </Text>
        {profileError ? <Text style={[styles.authErrorText, { color: colors.destructive }]}>{t("تحقق من الاتصال ثم حاول مرة أخرى.", "Check your connection and try again.")}</Text> : null}
        <View style={styles.authErrorActions}>
          <Pressable onPress={() => void retryProfile()} style={[styles.authErrorButton, { backgroundColor: colors.primary }]}>
              <Text style={[styles.authErrorButtonText, { color: colors.primaryForeground }]}>{t("إعادة المحاولة", "Try again")}</Text>
          </Pressable>
          <Pressable onPress={() => void logoutAjyal()} style={[styles.authErrorButton, { borderColor: colors.border, borderWidth: 1 }]}>
              <Text style={[styles.authErrorButtonText, { color: colors.foreground }]}>{t("تسجيل الخروج", "Sign out")}</Text>
          </Pressable>
        </View>
      </View>
    );
  }
  // The session was rejected by the server (expired/revoked refresh token).
  // Never sign the user out automatically: keep every screen and all stored
  // data, and show a blocking re-login prompt. Only his tap signs out.
  if (!isPasswordRecovery && sessionExpired && isAuthenticated) {
    overlay = (
      <AccessStateScreen
        title={t("انتهت الجلسة", "Your session expired")}
        body={t("انتهت صلاحية جلستك على المنصة. كل بياناتك محفوظة ولن يتم تسجيل خروجك تلقائياً. سجل الدخول مرة أخرى للمتابعة.", "Your session on the platform expired. All your data is still here and you were not signed out. Sign in again to continue.")}
        actionLabel={t("تسجيل الدخول مرة أخرى", "Sign in again")}
        onAction={() => void logoutAjyal()}
        colors={colors}
      />
    );
  }
  if (
    !isPasswordRecovery &&
    shouldRenderSignInForm({
      isLoading: authLoading,
      isAuthenticated,
      isPublicRoute,
    })
  ) {
    const isSignup = authMode === 'signup';
    const openForgotPassword = () => {
      router.push('/forgot-password');
    };
    const startHostedAuth = async (mode: 'login' | 'signup') => {
      setAuthSubmitting(true);
      setAuthError(null);
      try {
          await login(mode, signupRole, { email, password, fullName });
      } catch (error) {
        setAuthError(error instanceof Error ? error.message : t('تعذر تسجيل الدخول', 'Unable to sign in'));
      } finally {
        setAuthSubmitting(false);
      }
    };
    const startGoogleAuth = async () => {
      setAuthSubmitting(true);
      setAuthError(null);
      try {
        await loginWithGoogle(isSignup ? signupRole : undefined, isSignup);
      } catch (error) {
        setAuthError(error instanceof Error ? error.message : t('تعذر تسجيل الدخول باستخدام Google', 'Unable to sign in with Google'));
      } finally {
        setAuthSubmitting(false);
      }
    };
    const startAppleAuth = async () => {
      setAuthSubmitting(true);
      setAuthError(null);
      try {
        await loginWithApple(isSignup ? signupRole : undefined, isSignup);
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        if (message !== 'تم إلغاء تسجيل الدخول') setAuthError(message || t('تعذر تسجيل الدخول باستخدام Apple', 'Unable to sign in with Apple'));
      } finally {
        setAuthSubmitting(false);
      }
    };
    overlay = (
      <View style={[styles.authScreen, { backgroundColor: colors.background }]}>
        <KeyboardAwareScrollViewCompat
          style={styles.authScroll}
          contentContainerStyle={[styles.authContent, { width: viewportWidth }]}
          bottomOffset={28}
          keyboardDismissMode="on-drag"
        >
          <LinearGradient colors={[colors.primary, '#286A9E', colors.teal]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.authHero, { width: viewportWidth }]}>
            <View style={[styles.authHeroOrb, styles.authHeroOrbOne, { backgroundColor: colors.tint }]} />
            <View style={[styles.authHeroOrb, styles.authHeroOrbTwo, { backgroundColor: colors.accent }]} />
            <View style={styles.authHeroTop}>
              <View style={[styles.heroLogoFrame, { backgroundColor: colors.card }]}>
                <Image source={BRAND_ICON} style={styles.heroLogo} />
              </View>
              <View style={styles.heroBrandCopy}>
                <Text style={[styles.heroBrandName, { color: colors.primaryForeground }]}>أجيال المعرفة</Text>
                <Text style={[styles.heroBrandTagline, { color: colors.tint }]}>{t('نتعلم اليوم، نصنع الغد', 'Learn today, shape tomorrow')}</Text>
              </View>
            </View>
            <View style={styles.heroCopy}>
               <View style={styles.heroKicker}><View style={[styles.heroKickerDot, { backgroundColor: colors.accent }]} /><Text style={[styles.heroKickerText, { color: colors.tint }]}>{t('مساحتك التعليمية', 'Your learning space')}</Text></View>
               <Text style={[styles.heroTitle, { color: colors.primaryForeground }]}>{isSignup ? t('ابدأ رحلتك معنا', 'Start your journey with us') : t('مستقبلك يبدأ من هنا', 'Your future starts here')}</Text>
               <Text style={[styles.heroBody, { color: colors.tint }]}>{isSignup ? t('حساب واحد يفتح لك تجربة تعلم مصممة لأهدافك.', 'One account opens a learning experience built around your goals.') : t('كل ما تحتاجه للتعلم والتقدم، في مكان واحد.', 'Everything you need to learn and move forward, in one place.')}</Text>
            </View>
          </LinearGradient>

          <View style={[styles.authSheet, { backgroundColor: colors.card, width: viewportWidth }]}>
            <View style={[styles.sheetHandle, { backgroundColor: colors.border }]} />
             <Text style={[styles.authTitle, { color: colors.foreground }]}>{isSignup ? t('أنشئ حسابك الآن', 'Create your account') : t('أهلًا بعودتك', 'Welcome back')}</Text>
             <Text style={[styles.authBody, { color: colors.mutedForeground }]}>{isSignup ? t('اختر نوع حسابك وابدأ بخطوة بسيطة.', 'Choose your account type and start with one simple step.') : t('سجّل دخولك للعودة إلى مساحتك التعليمية.', 'Sign in to return to your learning space.')}</Text>

            <View style={[styles.authModeSwitch, { backgroundColor: colors.muted }]}>
              <Pressable testID="signup-mode-button" onPress={() => setAuthMode('signup')} style={[styles.authMode, isSignup && { backgroundColor: colors.card }]}>
                 <Text style={[styles.authModeText, { color: isSignup ? colors.foreground : colors.mutedForeground }]}>{t('إنشاء حساب', 'Create account')}</Text>
              </Pressable>
              <Pressable testID="login-mode-button" onPress={() => setAuthMode('login')} style={[styles.authMode, !isSignup && { backgroundColor: colors.card }]}>
                 <Text style={[styles.authModeText, { color: !isSignup ? colors.foreground : colors.mutedForeground }]}>{t('تسجيل الدخول', 'Sign in')}</Text>
              </Pressable>
            </View>

            <Pressable testID="google-login-button" onPress={() => void startGoogleAuth()} style={({ pressed }) => [styles.googleButton, { backgroundColor: colors.card, borderColor: colors.border }, pressed && styles.pressed]}>
              <View style={[styles.googleMark, { borderColor: colors.border }]}><Text style={styles.googleMarkText}>G</Text></View>
               <Text style={[styles.googleButtonText, { color: colors.foreground }]}>{t('المتابعة باستخدام Google', 'Continue with Google')}</Text>
              <View style={styles.googleSpacer} />
            </Pressable>

            {Platform.OS === 'ios' ? (
              <AppleAuthentication.AppleAuthenticationButton
                testID="apple-login-button"
                buttonType={isSignup ? AppleAuthentication.AppleAuthenticationButtonType.SIGN_UP : AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
                buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
                cornerRadius={14}
                style={styles.appleButton}
                onPress={() => void startAppleAuth()}
              />
            ) : null}

            <View style={styles.orRow}>
              <View style={[styles.orLine, { backgroundColor: colors.border }]} />
               <Text style={[styles.orText, { color: colors.mutedForeground }]}>{t('أو باستخدام البريد الإلكتروني', 'or use email')}</Text>
              <View style={[styles.orLine, { backgroundColor: colors.border }]} />
            </View>

            {isSignup ? (
              <>
                <View style={styles.rolePicker}>
                   <Text style={[styles.roleLabel, { color: colors.mutedForeground }]}>{t('أريد التسجيل كـ', 'I want to join as')}</Text>
                  <View style={styles.roleOptions}>
                    {([
                        { value: 'student' as const, title: t('طالب', 'Student'), body: t('أبحث عن معلم', 'I am looking for a teacher') },
                        { value: 'teacher' as const, title: t('معلم', 'Teacher'), body: t('أريد التدريس', 'I want to teach') },
                    ]).map((item) => {
                      const active = signupRole === item.value;
                      return (
                        <Pressable key={item.value} testID={`signup-role-${item.value}`} onPress={() => setSignupRole(item.value)} style={({ pressed }) => [styles.roleOption, { borderColor: active ? colors.teal : colors.border, backgroundColor: active ? colors.tealSoft : colors.card }, pressed && styles.pressed]}>
                          <Feather name={item.value === 'student' ? 'book-open' : 'briefcase'} size={19} color={active ? colors.teal : colors.mutedForeground} />
                          <View style={styles.roleOptionCopy}>
                            <Text style={[styles.roleTitle, { color: active ? colors.teal : colors.foreground }]}>{item.title}</Text>
                            <Text style={[styles.roleBody, { color: colors.mutedForeground }]}>{item.body}</Text>
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
                 <AuthInput icon="user" placeholder={t('الاسم الكامل', 'Full name')} value={fullName} onChangeText={setFullName} colors={colors} />
              </>
            ) : null}

             <AuthInput icon="mail" placeholder={t('البريد الإلكتروني', 'Email address')} value={email} onChangeText={setEmail} colors={colors} keyboardType="email-address" autoCapitalize="none" />
            <View style={styles.passwordWrap}>
               <AuthInput icon="lock" placeholder={t('كلمة المرور', 'Password')} value={password} onChangeText={setPassword} colors={colors} secureTextEntry={!showPassword} />
              <Pressable testID="toggle-password-visibility" onPress={() => setShowPassword((value) => !value)} style={styles.passwordToggle} hitSlop={8}>
                <Feather name={showPassword ? 'eye-off' : 'eye'} size={17} color={colors.mutedForeground} />
              </Pressable>
            </View>

             {!isSignup ? (
               <View style={styles.authOptionsRow}>
                <Pressable testID="forgot-password-button" onPress={openForgotPassword} style={styles.forgotInlineButton}>
                  <Text style={[styles.forgotText, { color: colors.teal }]}>{t('نسيت كلمة المرور؟', 'Forgot your password?')}</Text>
                </Pressable>
              </View>
            ) : null}

            <Pressable testID={isSignup ? 'signup-button' : 'login-button'} onPress={() => void startHostedAuth(authMode)} style={({ pressed }) => [styles.loginButton, { backgroundColor: colors.primary }, pressed && styles.pressed]}>
               <Text style={[styles.loginButtonText, { color: colors.primaryForeground }]}>{authSubmitting ? t('جارٍ التحويل...', 'Working…') : isSignup ? t('إنشاء الحساب', 'Create account') : t('تسجيل الدخول', 'Sign in')}</Text>
              <Text style={[styles.loginArrow, { color: colors.tint }]}>←</Text>
            </Pressable>
            {authError ? <Text style={[styles.authError, { color: colors.destructive }]}>{authError}</Text> : null}
            <View style={styles.authTrustRow}>
              <Feather name="shield" size={13} color={colors.teal} />
               <Text style={[styles.authFootnote, { color: colors.mutedForeground }]}>{isSignup && signupRole === 'teacher' ? t('حساب المعلم يحتاج مراجعة الإدارة قبل التفعيل', 'Teacher accounts require admin review before activation') : t('بياناتك محمية ومصادقتك آمنة', 'Your data is protected and your sign-in is secure')}</Text>
            </View>
            <View style={styles.authLegalRow}>
               <Pressable testID="terms-link" onPress={() => router.push('/terms')}><Text style={[styles.authLegalText, { color: colors.teal }]}>{t('شروط الاستخدام', 'Terms of use')}</Text></Pressable>
              <Text style={[styles.authLegalSeparator, { color: colors.border }]}>·</Text>
               <Pressable testID="privacy-link" onPress={() => router.push('/privacy')}><Text style={[styles.authLegalText, { color: colors.teal }]}>{t('سياسة الخصوصية', 'Privacy policy')}</Text></Pressable>
            </View>
          </View>
        </KeyboardAwareScrollViewCompat>
      </View>
    );
    if (!showEmailAccess) {
      overlay = (
        <PhoneAuthScreen
          onSendCode={({ phone, mode, role, fullName: name }) => sendPhoneOtp({ phone, mode, role, fullName: name })}
          onVerifyCode={({ phone, code, mode, role }) => verifyPhoneOtp({ phone, code, mode, role })}
          onHiddenEmailAccess={() => setShowEmailAccess(true)}
        />
      );
    }
  }
  if (!isPasswordRecovery && isAuthenticated && !profileLoading && (profileError || !profile)) {
    overlay = (
      <AccessStateScreen
        title={t("تعذر التحقق من الحساب", "We couldn't verify your account")}
        body={t("لم نتمكن من قراءة ملفك وصلاحياتك من المنصة. لا يمكن فتح التطبيق قبل اكتمال التحقق.", "We couldn't read your profile and permissions. The app stays locked until verification is complete.")}
        actionLabel={t("إعادة المحاولة", "Try again")}
        onAction={() => void retryProfile()}
        colors={colors}
      />
    );
  }
  if (!isPasswordRecovery && isAuthenticated && profile?.isBanned) {
    overlay = (
      <AccessStateScreen
        title={t("الحساب مقيّد", "Account restricted")}
        body={t("تم تقييد الوصول إلى هذا الحساب. تواصل مع الدعم لمراجعة الحالة.", "Access to this account is restricted. Contact support to review its status.")}
        actionLabel={t("تسجيل الخروج", "Sign out")}
        onAction={() => void logoutAjyal()}
        colors={colors}
      />
    );
  }
  if (!isPasswordRecovery && isAuthenticated && profile && !roleResolved) {
    overlay = (
      <AccessStateScreen
        title={t("تعذر تحديد صلاحيات الحساب", "Couldn't resolve account permissions")}
        body={t("لم تصل هوية الدور من منصة أجيال المعرفة. لن نفتح واجهة الطالب أو المعلم قبل اكتمال التحقق.", "The platform did not return a confirmed account role. The student or teacher area stays locked until verification completes.")}
        actionLabel={t("إعادة المحاولة", "Try again")}
        onAction={() => void retryProfile()}
        colors={colors}
      />
    );
  }
  if (!isPasswordRecovery && isAuthenticated && profile?.role === 'teacher' && profile.teacherApproved !== true) {
    if (TEACHER_REVIEW_ALLOWED_PATHS.has(pathname)) {
      overlay = null;
    } else {
      overlay = <TeacherReviewAccessScreen status={profile.teacherApproved === false ? "rejected" : "pending"} onRetry={() => void retryProfile()} onLogout={() => void logoutAjyal()} />;
    }
  }
  if (!isPasswordRecovery && isAuthenticated && profile && profile.role !== 'student' && profile.role !== 'teacher') {
    overlay = (
      <AccessStateScreen
        title={t("نوع الحساب غير مدعوم في تطبيق الهاتف", "This account type is not supported on mobile")}
        body={`${t("الدور الحالي", "Current role")}: ${profile.roleLabel}. ${t("استخدم المنصة المناسبة لهذا الحساب.", "Use the appropriate platform for this account.")}`}
        actionLabel={t("تسجيل الخروج", "Sign out")}
        onAction={() => void logoutAjyal()}
        colors={colors}
      />
    );
  }
  // New accounts (student or teacher) must finish their data before the app opens.
  if (!isPasswordRecovery && isAuthenticated && profile && roleResolved && (role === 'student' || role === 'teacher') && !profile.isBanned) {
    if (completion.status === 'checking') {
      overlay = (
        <View style={[styles.loadingScreen, { backgroundColor: colors.background }]}>
          <View style={styles.bootCluster}>
            <Image source={BRAND_STAR} style={styles.bootStar} resizeMode="contain" />
            <Text style={[styles.bootTitle, { color: colors.primary }]}>{t('جاري تحميل بياناتك', 'Loading your data')}</Text>
            <Text style={[styles.bootTagline, { color: colors.mutedForeground }]}>{t('رحلة تعليمية ممتعة', 'A joyful learning journey')}</Text>
            <BootProgressBar />
          </View>
        </View>
      );
    } else if (completion.status === 'incomplete' && completion.initial) {
      overlay = role === 'teacher' ? (
        <TeacherCompleteProfileScreen
          key={role}
          initial={completion.initial}
          subjects={completion.subjects}
          certificates={completion.certificates}
          saving={completion.saving}
          error={completion.error}
          uploadingCertificate={completion.uploadingCertificate}
          certificateError={completion.certificateError}
          onSubmit={(values) => void completion.submit(values)}
          onUploadCertificate={(name, file) => completion.uploadCertificate(name, file)}
          onLogout={() => void logoutAjyal()}
          awaitingCode={completion.awaitingCode}
          onConfirmCode={(code) => void completion.confirm(code)}
          onCancelCode={completion.cancelCode}
        />
      ) : (
        <CompleteProfileScreen
          key={role}
          role={role}
          initial={completion.initial}
          subjects={[]}
          saving={completion.saving}
          error={completion.error}
          onSubmit={(values) => void completion.submit(values)}
          onLogout={() => void logoutAjyal()}
          awaitingCode={completion.awaitingCode}
          onConfirmCode={(code) => void completion.confirm(code)}
          onCancelCode={completion.cancelCode}
        />
      );
    }
    // Approved teachers only: after completing their data, teachers wait for
    // the admin decision before the account can be used at all.
    if (!overlay && role === 'teacher' && completion.status !== 'incomplete') {
      if (teacherApproval.status === 'loading') {
        overlay = (
          <View style={[styles.loadingScreen, { backgroundColor: colors.background }]}>
            <View style={styles.bootCluster}>
              <Image source={BRAND_STAR} style={styles.bootStar} resizeMode="contain" />
              <Text style={[styles.bootTitle, { color: colors.primary }]}>{t('جاري تحميل بياناتك', 'Loading your data')}</Text>
              <Text style={[styles.bootTagline, { color: colors.mutedForeground }]}>{t('رحلة تعليمية ممتعة', 'A joyful learning journey')}</Text>
              <BootProgressBar />
            </View>
          </View>
        );
      } else if (teacherApproval.status === 'pending' || teacherApproval.status === 'rejected') {
        overlay = (
          <TeacherPendingApprovalScreen
            status={teacherApproval.status}
            onLogout={() => void logoutAjyal()}
          />
        );
      }
    }
  }
  const canShowOnboarding = onboardingResolved
    && showOnboarding
    && !isPublicRoute
    && !isPasswordRecovery
    && !bootstrapLoading
    && !bootstrapTimedOut
    // Onboarding is a first-use, pre-auth flow. A restored session should
    // never be covered by welcome screens, even if local onboarding storage
    // was cleared or the app was updated on the device.
    && !isAuthenticated;
  if (canShowOnboarding) {
    overlay = (
      <OnboardingScreen
        onComplete={() => {
          setShowOnboarding(false);
          void AsyncStorage.setItem(ONBOARDING_COMPLETED_KEY, '1').catch((error) => {
            console.warn('[onboarding] Could not save completion state:', error instanceof Error ? error.message : error);
          });
        }}
      />
    );
  }
  // The profile-completion and teacher-approval hooks only flip to their
  // loading states in an effect AFTER their inputs arrive, so without this
  // override the home screen flashes uncovered between the bootstrap loader
  // and those loaders (the startup flicker). Keep the boot screen up
  // continuously until every startup check resolves.
  const startupChecksPending = !isPasswordRecovery && (
    (bootstrapLoading && !bootstrapTimedOut)
    || Boolean(isAuthenticated && profile && roleResolved
        && (role === 'student' || role === 'teacher') && !profile.isBanned
        && (completion.status === 'idle' || completion.status === 'checking'))
    || Boolean(isAuthenticated && profile && roleResolved && role === 'teacher' && !profile.isBanned
        && completion.status !== 'incomplete'
        && (teacherApproval.status === 'loading' || teacherApproval.status === 'not-teacher'))
  );
  if (startupChecksPending) {
    overlay = (
      <View style={[styles.loadingScreen, { backgroundColor: colors.background }]}>
        <View style={styles.bootCluster}>
          <Image source={BRAND_STAR} style={styles.bootStar} resizeMode="contain" />
          <Text style={[styles.bootTitle, { color: colors.primary }]}>{t('جاري تحميل بياناتك', 'Loading your data')}</Text>
          <Text style={[styles.bootTagline, { color: colors.mutedForeground }]}>{t('رحلة تعليمية ممتعة', 'A joyful learning journey')}</Text>
          <BootProgressBar />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.rootNavigator}>
      <Stack screenOptions={{ headerBackTitle: 'رجوع', animation: 'fade' }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="find-teacher" options={{ headerShown: false }} />
        <Stack.Screen name="subscriptions" options={{ headerShown: false }} />
        <Stack.Screen name="subscription" options={{ headerShown: false }} />
        <Stack.Screen name="invoices" options={{ headerShown: false }} />
        <Stack.Screen name="smart-teacher" options={{ headerShown: false }} />
        <Stack.Screen name="homework-solver" options={{ headerShown: false }} />
        <Stack.Screen name="materials" options={{ headerShown: false }} />
        <Stack.Screen name="teacher-learning-materials" options={{ headerShown: false }} />
        <Stack.Screen name="teacher-materials" options={{ headerShown: false }} />
        <Stack.Screen name="students" options={{ headerShown: false }} />
        <Stack.Screen name="wallet" options={{ headerShown: false }} />
        <Stack.Screen name="teacher-withdrawals" options={{ headerShown: false }} />
        <Stack.Screen name="call-wallet" options={{ headerShown: false }} />
        <Stack.Screen name="chat" options={{ headerShown: false }} />
        <Stack.Screen name="help-center" options={{ headerShown: false }} />
        <Stack.Screen name="support" options={{ headerShown: false }} />
        <Stack.Screen name="rating" options={{ headerShown: false }} />
        <Stack.Screen name="booking" options={{ headerShown: false }} />
        <Stack.Screen name="in-person" options={{ headerShown: false }} />
        <Stack.Screen name="live-session" options={{ headerShown: false }} />
        <Stack.Screen name="auth/callback" options={{ headerShown: false }} />
        <Stack.Screen name="forgot-password" options={{ headerShown: false }} />
        <Stack.Screen name="reset-password" options={{ headerShown: false }} />
        <Stack.Screen name="payment-success" options={{ headerShown: false }} />
        <Stack.Screen name="privacy" options={{ headerShown: false }} />
        <Stack.Screen name="terms" options={{ headerShown: false }} />
        <Stack.Screen name="delete-account" options={{ headerShown: false }} />
        <Stack.Screen name="settings" options={{ headerShown: false }} />
        <Stack.Screen name="permissions" options={{ headerShown: false }} />
        <Stack.Screen name="community" options={{ headerShown: false }} />
        <Stack.Screen name="community-post" options={{ headerShown: false }} />
        <Stack.Screen name="community-compose" options={{ headerShown: false }} />
        <Stack.Screen name="requests" options={{ headerShown: false }} />
      </Stack>
      {overlay ? <View style={styles.overlay}>{overlay}</View> : null}
    </View>
  );
}

function AccessStateScreen({
  title,
  body,
  actionLabel,
  onAction,
  colors,
}: {
  title: string;
  body: string;
  actionLabel: string;
  onAction: () => void;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <View style={[styles.accessScreen, { backgroundColor: colors.background }]}>
      <View style={[styles.accessCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={[styles.accessIcon, { backgroundColor: colors.tealSoft }]}>
          <Feather name="shield" size={24} color={colors.teal} />
        </View>
        <Text style={[styles.accessTitle, { color: colors.foreground }]}>{title}</Text>
        <Text style={[styles.accessBody, { color: colors.mutedForeground }]}>{body}</Text>
        <Pressable testID="access-state-action" onPress={onAction} style={[styles.accessButton, { backgroundColor: colors.primary }]}>
          <Text style={[styles.accessButtonText, { color: colors.primaryForeground }]}>{actionLabel}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function AuthInput({
  icon,
  colors,
  ...props
}: TextInputProps & {
  icon: keyof typeof Feather.glyphMap;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <View style={[styles.inputWrap, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Feather name={icon} size={17} color={colors.mutedForeground} />
      <TextInput
        {...props}
        placeholderTextColor={colors.mutedForeground}
        style={[styles.input, { color: colors.foreground }, props.style]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  rootNavigator: { flex: 1 },
  overlay: { ...StyleSheet.absoluteFill, zIndex: 20 },
  authScreen: { flex: 1 },
  loadingScreen: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  accessScreen: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  accessCard: { width: '100%', maxWidth: 390, borderRadius: 24, borderWidth: 1, padding: 24, alignItems: 'center' },
  accessIcon: { width: 58, height: 58, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  accessTitle: { fontSize: 22, fontFamily: 'Inter_700Bold', textAlign: 'center', writingDirection: 'rtl' },
  accessBody: { fontSize: 13, lineHeight: 22, fontFamily: 'Inter_400Regular', textAlign: 'center', writingDirection: 'rtl', marginTop: 10 },
  accessButton: { width: '100%', borderRadius: 14, paddingVertical: 13, alignItems: 'center', marginTop: 22 },
  accessButtonText: { fontSize: 14, fontFamily: 'Inter_700Bold' },
  authScroll: { flex: 1, width: '100%', alignSelf: 'stretch' },
  authContent: { flexGrow: 1, width: '100%', alignSelf: 'stretch', alignItems: 'stretch', paddingBottom: 28 },
  authHero: { width: '100%', alignSelf: 'stretch', minHeight: 289, paddingHorizontal: 24, paddingTop: 34, paddingBottom: 28, overflow: 'hidden', position: 'relative' },
  authHeroTop: { flexDirection: 'row-reverse', alignItems: 'center', gap: 11, zIndex: 2 },
  heroLogoFrame: { width: 58, height: 58, borderRadius: 19, alignItems: 'center', justifyContent: 'center', padding: 5, shadowColor: '#0B2B54', shadowOpacity: 0.2, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 4 },
  heroLogo: { width: 48, height: 48, borderRadius: 15 },
  heroBrandCopy: { alignItems: 'flex-end' },
  heroBrandName: { fontSize: 16, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  heroBrandTagline: { fontSize: 10, fontFamily: 'Inter_400Regular', writingDirection: 'rtl', marginTop: 3 },
  heroCopy: { alignItems: 'flex-end', marginTop: 42, zIndex: 2 },
  heroKicker: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  heroKickerDot: { width: 7, height: 7, borderRadius: 4 },
  heroKickerText: { fontSize: 11, fontFamily: 'Inter_600SemiBold', writingDirection: 'rtl' },
  heroTitle: { width: '100%', fontSize: 31, lineHeight: 40, letterSpacing: -0.8, fontFamily: 'Inter_700Bold', textAlign: 'right', writingDirection: 'rtl', marginTop: 10 },
  heroBody: { width: '100%', fontSize: 12, lineHeight: 20, fontFamily: 'Inter_400Regular', textAlign: 'right', writingDirection: 'rtl', marginTop: 6 },
  authHeroOrb: { position: 'absolute', borderRadius: 999, opacity: 0.12 },
  authHeroOrbOne: { width: 240, height: 240, left: -86, top: -69 },
  authHeroOrbTwo: { width: 155, height: 155, right: -49, bottom: -63 },
  authSheet: { width: '100%', alignSelf: 'stretch', marginTop: -28, borderTopLeftRadius: 31, borderTopRightRadius: 31, paddingHorizontal: 23, paddingTop: 16, paddingBottom: 27, zIndex: 5, shadowColor: '#0B1C36', shadowOpacity: 0.13, shadowRadius: 22, shadowOffset: { width: 0, height: -7 }, elevation: 8 },
  sheetHandle: { width: 40, height: 4, borderRadius: 3, alignSelf: 'center', marginBottom: 19 },
  authBrand: { width: 78, height: 78, borderRadius: 25, borderWidth: 1, alignItems: 'center', justifyContent: 'center', marginBottom: 9, shadowColor: '#173E8C', shadowOpacity: 0.12, shadowRadius: 18, shadowOffset: { width: 0, height: 7 }, elevation: 4 },
  authLogo: { width: 62, height: 62, borderRadius: 19 },
  brandName: { fontSize: 12, fontFamily: 'Inter_700Bold', writingDirection: 'rtl', marginBottom: 24 },
  loadingLogo: { width: 63, height: 63, borderRadius: 21, alignItems: 'center', justifyContent: 'center', marginBottom: 25 },
  logoImage: { width: 43, height: 43, borderRadius: 13, opacity: 0.7 },
  authTitle: { fontSize: 23, letterSpacing: -0.4, fontFamily: 'Inter_700Bold', marginBottom: 5, textAlign: 'right', writingDirection: 'rtl' },
  authBody: { maxWidth: 310, fontSize: 11, lineHeight: 18, fontFamily: 'Inter_400Regular', textAlign: 'right', writingDirection: 'rtl', marginBottom: 15 },
  authModeSwitch: { width: '100%', maxWidth: 340, borderRadius: 14, padding: 4, flexDirection: 'row-reverse', marginBottom: 13 },
  authMode: { flex: 1, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  authModeText: { fontSize: 11, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  appleButton: { width: '100%', maxWidth: 340, height: 49, marginBottom: 15 },
  googleButton: { width: '100%', maxWidth: 340, minHeight: 49, borderRadius: 14, borderWidth: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, marginBottom: 15 },
  googleMark: { width: 25, height: 25, borderRadius: 13, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  googleMarkText: { color: '#4285F4', fontSize: 16, fontWeight: '700' },
  googleButtonText: { flex: 1, fontSize: 12, fontFamily: 'Inter_700Bold', textAlign: 'center', writingDirection: 'rtl' },
  googleSpacer: { width: 25 },
  orRow: { width: '100%', maxWidth: 340, flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 },
  orLine: { flex: 1, height: 1 },
  orText: { fontSize: 9, fontFamily: 'Inter_400Regular', writingDirection: 'rtl' },
  inputWrap: { width: '100%', maxWidth: 340, minHeight: 49, borderRadius: 14, borderWidth: 1, flexDirection: 'row-reverse', alignItems: 'center', paddingHorizontal: 13, marginBottom: 10 },
  input: { flex: 1, minHeight: 47, fontSize: 12, fontFamily: 'Inter_400Regular', textAlign: 'right', writingDirection: 'rtl', paddingHorizontal: 9 },
  passwordWrap: { width: '100%', maxWidth: 340, position: 'relative' },
  passwordToggle: { position: 'absolute', left: 13, top: 15 },
  authOptionsRow: { width: '100%', maxWidth: 340, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between', marginTop: -2, marginBottom: 15 },
  forgotInlineButton: { alignItems: 'flex-start', paddingVertical: 4 },
  forgotText: { fontSize: 10, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
   rolePicker: { width: '100%', maxWidth: 340, marginBottom: 9 },
   roleLabel: { fontSize: 10, fontFamily: 'Inter_600SemiBold', textAlign: 'right', writingDirection: 'rtl', marginBottom: 6 },
   roleOptions: { flexDirection: 'row', gap: 8 },
   roleOption: { flex: 1, minHeight: 68, borderRadius: 14, borderWidth: 1.5, flexDirection: 'row-reverse', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 7, gap: 8 },
   roleOptionCopy: { flex: 1, alignItems: 'flex-end' },
   roleTitle: { fontSize: 11, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
   roleBody: { fontSize: 8, lineHeight: 12, fontFamily: 'Inter_400Regular', writingDirection: 'rtl', marginTop: 2 },
  loginButton: { width: '100%', maxWidth: 340, minHeight: 51, borderRadius: 14, paddingHorizontal: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 11, marginTop: 1 },
  loginButtonText: { fontSize: 13, fontFamily: 'Inter_700Bold' },
  loginArrow: { fontSize: 18, lineHeight: 17 },
  authTrustRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, marginTop: 18 },
  authFootnote: { fontSize: 10, fontFamily: 'Inter_500Medium' },
  authLegalRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 12 },
  authLegalText: { fontSize: 10, fontFamily: 'Inter_600SemiBold', writingDirection: 'rtl' },
  authLegalSeparator: { fontSize: 12 },
  authSkeleton: { width: 154, height: 13, borderRadius: 6 },
  authSkeletonSmall: { width: 105, marginTop: 10 },
  loadingTagline: { fontSize: 13, lineHeight: 20, fontFamily: 'Inter_500Medium', textAlign: 'center', writingDirection: 'rtl' },
  bootCluster: { alignItems: 'center', marginTop: -40 },
  bootStar: { width: 120, height: 120 },
  bootTitle: { fontSize: 16, lineHeight: 24, fontFamily: 'Inter_700Bold', textAlign: 'center', writingDirection: 'rtl', marginTop: 28 },
  bootTagline: { fontSize: 12, lineHeight: 18, fontFamily: 'Inter_500Medium', textAlign: 'center', writingDirection: 'rtl', marginTop: 6 },
  bootTrack: { width: BOOT_TRACK_W, height: 5, borderRadius: 3, backgroundColor: '#E8ECEF', marginTop: 16, overflow: 'hidden' },
  bootSegment: { width: BOOT_SEG_W, height: 5, borderRadius: 3, backgroundColor: '#31A67F' },
  authErrorTitle: { width: '100%', maxWidth: 340, fontSize: 20, fontFamily: 'Inter_700Bold', textAlign: 'center', writingDirection: 'rtl', marginTop: 18 },
  authErrorText: { width: '100%', maxWidth: 340, fontSize: 12, lineHeight: 20, fontFamily: 'Inter_400Regular', textAlign: 'center', writingDirection: 'rtl', marginTop: 10 },
  authErrorActions: { width: '100%', maxWidth: 340, gap: 10, marginTop: 20 },
  authErrorButton: { minHeight: 46, borderRadius: 13, width: '100%', alignItems: 'center', justifyContent: 'center' },
  authErrorButtonText: { fontSize: 12, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  pressed: { opacity: 0.72 },
  authError: { width: '100%', maxWidth: 340, fontSize: 10, lineHeight: 17, textAlign: 'right', writingDirection: 'rtl', marginTop: 10 },
});

function PreferencesStatusBar() {
  const { isDark } = useAppPreferences();
  return <StatusBar style={isDark ? 'light' : 'dark'} />;
}

export default function RootLayout() {
  const [fontsReady, setFontsReady] = React.useState(false);

  useEffect(() => {
    let mounted = true;
    void appFontsReady.then(() => {
      if (mounted) setFontsReady(true);
    });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    // Keep the native splash up until the bundled fonts are ready so the first
    // rendered frame is never unstyled text. No boot UI replaces it.
    if (fontsReady) void SplashScreen.hideAsync();
  }, [fontsReady]);

  useEffect(() => {
    void enforceAvailableUpdate();
    void fetchUpdateInBackground();
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void fetchUpdateInBackground();
    });
    return () => appStateSubscription.remove();
  }, []);

  // Hold the whole tree until bundled fonts load; the native splash stays
  // visible underneath (preventAutoHideAsync above), so there is no flash of
  // unstyled text and no logo screen comes back.
  if (!fontsReady) return null;

  return (
    <SafeAreaProvider>
      <AppPreferencesProvider>
        <PreferencesStatusBar />
        <ErrorBoundary onError={(error, stack) => reportError(error, { componentStack: stack.slice(0, 1500) }, 'render')}>
          <QueryClientProvider client={queryClient}>
            <AuthProvider>
              <InternalCallProvider>
                <AjyalProvider>
                  <GestureHandlerRootView style={{ flex: 1 }}>
                    <KeyboardProvider>
                      <RootLayoutNav />
                      <IncomingCallOverlay />
                      <OfflineBanner />
                    </KeyboardProvider>
                  </GestureHandlerRootView>
                </AjyalProvider>
              </InternalCallProvider>
            </AuthProvider>
          </QueryClientProvider>
        </ErrorBoundary>
      </AppPreferencesProvider>
    </SafeAreaProvider>
  );
}