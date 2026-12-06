import React, { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import * as AuthSession from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";
import * as AppleAuthentication from "expo-apple-authentication";
import * as Crypto from "expo-crypto";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { unregisterPushToken } from "@workspace/api-client-react";
import { secureStorage, supabase, supabaseAuthStorageKey, supabaseConfigError } from "./supabase";
import { onSessionExpired } from "./authSessionRecovery";
import { hydrateQueryCache } from "./queryClient";
import { createInitialAuthBootstrapGate } from "./authBootstrap";

WebBrowser.maybeCompleteAuthSession();

export type AuthUser = {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
  roleHint?: string | null;
};

type AuthContextValue = {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isPasswordRecovery: boolean;
  /** The server rejected the session. The app shows a re-login prompt but
   *  never signs the user out by itself; all stored data stays. */
  sessionExpired: boolean;
  beginPasswordRecovery: () => void;
  retrySessionRestore: () => Promise<boolean>;
  login: (mode?: 'login' | 'signup', role?: 'student' | 'teacher', credentials?: { email: string; password: string; fullName?: string }) => Promise<void>;
  sendPhoneOtp: (input: { phone: string; mode: 'login' | 'signup'; role?: 'student' | 'teacher'; fullName?: string }) => Promise<void>;
  verifyPhoneOtp: (input: { phone: string; code: string; mode: 'login' | 'signup'; role?: 'student' | 'teacher' }) => Promise<void>;
  loginWithGoogle: (role?: 'student' | 'teacher', isSignup?: boolean) => Promise<void>;
  loginWithApple: (role?: 'student' | 'teacher', isSignup?: boolean) => Promise<void>;
  completePendingRole: (authenticatedEmail?: string | null) => Promise<void>;
  completePasswordRecovery: () => void;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue>({
  user: null,
  isLoading: true,
  isAuthenticated: false,
  isPasswordRecovery: false,
  sessionExpired: false,
  beginPasswordRecovery: () => undefined,
  retrySessionRestore: async () => false,
  login: async () => undefined,
  sendPhoneOtp: async () => undefined,
  verifyPhoneOtp: async () => undefined,
  loginWithGoogle: async () => undefined,
  loginWithApple: async () => undefined,
  completePendingRole: async () => undefined,
  completePasswordRecovery: () => undefined,
  logout: async () => undefined,
});

const AUTH_REQUEST_TIMEOUT_MS = 12_000;
const OAUTH_BROWSER_TIMEOUT_MS = 120_000;

function withTimeout<T>(promise: PromiseLike<T>, message: string, timeoutMs = AUTH_REQUEST_TIMEOUT_MS): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(message)), timeoutMs)),
  ]);
}

export async function getAuthToken(): Promise<string | null> {
  if (!supabase) return null;
  try {
    const { data } = await withTimeout(supabase.auth.getSession(), "انتهت مهلة الاتصال بالمنصة");
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

function mapUser(user: { id: string; email?: string | null; user_metadata?: Record<string, unknown> }): AuthUser {
  const metadata = user.user_metadata ?? {};
  const fullName = typeof metadata.full_name === "string" ? metadata.full_name.trim() : "";
  const [firstName, ...lastNameParts] = fullName.split(/\s+/).filter(Boolean);
  return {
    id: user.id,
    email: user.email ?? null,
    firstName: typeof metadata.first_name === "string" ? metadata.first_name : firstName ?? null,
    lastName: typeof metadata.last_name === "string" ? metadata.last_name : lastNameParts.join(" ") || null,
    profileImageUrl: typeof metadata.avatar_url === "string" ? metadata.avatar_url : null,
    roleHint: typeof metadata.role === "string" ? metadata.role : null,
  };
}

const NATIVE_SCHEME = "ajyalalmaerifa";
const PENDING_ROLE_KEY = "pending_role";
const PENDING_ROLE_EMAIL_KEY = "pending_role_email";

export function getAuthRedirectUri(): string {
  return Platform.OS === "web"
    ? AuthSession.makeRedirectUri({ path: "auth/callback" })
    : AuthSession.makeRedirectUri({
        scheme: NATIVE_SCHEME,
        path: "auth/callback",
      });
}

function getGoogleRedirectUri(): string {
  return getAuthRedirectUri();
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const authStateVersion = React.useRef(0);
  const deferSignedInUser = React.useRef(false);
  // Set only by the user's own sign-out action. Any other SIGNED_OUT event
  // means the session died on its own: keep the user and all stored data,
  // and surface the re-login prompt instead of forcing a logout.
  const explicitSignOut = React.useRef(false);

  useEffect(() => onSessionExpired(() => setSessionExpired(true)), []);

  useEffect(() => {
    if (!supabase) {
      setIsLoading(false);
      return;
    }
    let mounted = true;
    const initialSessionVersion = authStateVersion.current;
    const initialAuthBootstrap = createInitialAuthBootstrapGate((initialUser) => {
      if (!mounted) return;
      setUser(initialUser);
      setIsLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      if (_event === "INITIAL_SESSION") {
        initialAuthBootstrap.resolveFromInitialEvent(
          session?.user ? mapUser(session.user) : null,
          authStateVersion.current !== initialSessionVersion,
        );
        return;
      }
      authStateVersion.current += 1;
      if (_event === "PASSWORD_RECOVERY") setIsPasswordRecovery(true);
      if (_event === "SIGNED_OUT") {
        setIsPasswordRecovery(false);
        if (explicitSignOut.current) {
          explicitSignOut.current = false;
          setUser(null);
          setIsLoading(false);
        } else {
          // Session expired or was revoked without the user asking. Never
          // force a logout: keep everything and show the re-login prompt.
          setSessionExpired(true);
          setIsLoading(false);
        }
        return;
      }
      if (_event === "SIGNED_IN" || _event === "TOKEN_REFRESHED") {
        setSessionExpired(false);
        explicitSignOut.current = false;
      }
      if (_event === "SIGNED_IN" && deferSignedInUser.current) {
        setIsLoading(true);
        return;
      }
      setUser(session?.user ? mapUser(session.user) : null);
      setIsLoading(false);
    });
    // Fast start: read the saved session straight from secure storage (no
    // network) so the app can open immediately. supabase-js still validates and
    // refreshes the token in the background; a failed refresh now surfaces the
    // re-login prompt instead of signing the user out.
    if (supabaseAuthStorageKey) {
      void (async () => {
        try {
          const raw = await secureStorage.getItem(supabaseAuthStorageKey);
          if (!raw || !mounted || authStateVersion.current !== initialSessionVersion) return;
          const saved = JSON.parse(raw) as { user?: { id?: string; email?: string | null; user_metadata?: Record<string, unknown> }; refresh_token?: string };
          if (!saved?.user?.id || !saved.refresh_token) return;
          await hydrateQueryCache(saved.user.id);
          if (!mounted || authStateVersion.current !== initialSessionVersion) return;
          initialAuthBootstrap.resolveFromSessionQuery(
            mapUser({ id: saved.user.id, email: saved.user.email, user_metadata: saved.user.user_metadata }),
            false,
          );
        } catch (error) {
          console.warn("[auth] Fast session read failed:", error instanceof Error ? error.message : error);
        }
      })();
    }
    void withTimeout(supabase.auth.getSession(), "انتهت مهلة الاتصال بالمنصة")
      .then(({ data }) => {
        const stale = authStateVersion.current !== initialSessionVersion;
        if (!mounted || stale) return;
        initialAuthBootstrap.resolveFromSessionQuery(
          data.session?.user ? mapUser(data.session.user) : null,
          stale,
        );
      })
      .catch((error) => {
        if (!mounted) return;
        console.warn("[auth] Initial session could not be loaded:", error instanceof Error ? error.message : error);
        // A failed/empty session query is not proof of sign-out. Keep waiting
        // for INITIAL_SESSION; the root bootstrap timeout presents recovery.
      })
    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const login = useCallback(async (
    mode: 'login' | 'signup' = 'login',
    role: 'student' | 'teacher' = 'student',
    credentials?: { email: string; password: string; fullName?: string },
  ) => {
    if (!supabase) throw new Error(supabaseConfigError ?? "Supabase is not configured");
    if (!credentials?.email || !credentials.password) {
      throw new Error("أدخل البريد الإلكتروني وكلمة المرور أولاً");
    }
    const normalizedEmail = credentials.email.trim().toLowerCase();
    authStateVersion.current += 1;
    if (mode === "signup" && role === "teacher") {
      await AsyncStorage.setItem(PENDING_ROLE_KEY, "teacher");
      await AsyncStorage.setItem(PENDING_ROLE_EMAIL_KEY, normalizedEmail);
      deferSignedInUser.current = true;
    } else if (mode === "signup") {
      await AsyncStorage.removeItem(PENDING_ROLE_KEY);
      await AsyncStorage.removeItem(PENDING_ROLE_EMAIL_KEY);
    }
    const result = mode === "signup"
      ? await supabase.auth.signUp({
          email: normalizedEmail,
          password: credentials.password,
          options: {
            data: {
              full_name: credentials.fullName?.trim() || undefined,
              role,
            },
          },
        })
      : await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password: credentials.password,
        });
    if (result.error) {
      deferSignedInUser.current = false;
      await AsyncStorage.multiRemove([PENDING_ROLE_KEY, PENDING_ROLE_EMAIL_KEY]);
      throw new Error(result.error.message);
    }
    if (mode === "signup" && !result.data.session) {
      deferSignedInUser.current = false;
      throw new Error(
        role === "teacher"
          ? "تم إنشاء حسابك كمعلم. الخطوة 1: أكّد بريدك من الرسالة التي وصلتك. الخطوة 2: انتظر موافقة الإدارة على حسابك."
          : "تم إنشاء الحساب. افتح رسالة التأكيد في بريدك واضغط الرابط، ثم سجّل الدخول.",
      );
    }
    if (result.data.user) {
      try {
        // A teacher signup must finish the deferred role handoff before the
        // profile query is enabled. Otherwise /me can return 403 once and
        // leave the app stuck on the account-verification screen.
        if (mode === "signup" || mode === "login") {
          await completePendingRole(result.data.user.email ?? normalizedEmail);
        }
      } catch (error) {
        setIsLoading(false);
        throw error;
      } finally {
        deferSignedInUser.current = false;
      }
      // Do not wait for the auth event callback to update the navigation tree.
      // Some native Supabase storage adapters deliver that event after the
      // bootstrap query has already started, which leaves the app on its
      // loading screen after a successful password login.
      setUser(mapUser(result.data.user));
      setIsLoading(false);
    }
  }, []);

  const completePendingRole = useCallback(async (authenticatedEmail?: string | null) => {
    if (!supabase) throw new Error(supabaseConfigError ?? "Supabase is not configured");
    const pendingRole = await AsyncStorage.getItem(PENDING_ROLE_KEY);
    if (pendingRole !== "teacher") return;
    const pendingEmail = await AsyncStorage.getItem(PENDING_ROLE_EMAIL_KEY);
    const normalizedAuthenticatedEmail = authenticatedEmail?.trim().toLowerCase() ?? "";
    if (pendingEmail && pendingEmail !== normalizedAuthenticatedEmail) {
      // Never allow a deferred teacher role to follow a different account.
      // Clear the stale handoff so a later login cannot inherit it.
      await AsyncStorage.multiRemove([PENDING_ROLE_KEY, PENDING_ROLE_EMAIL_KEY]);
      return;
    }
    const { error } = await withTimeout(
      supabase.rpc("set_new_user_role", { _role: "teacher" }),
      "انتهت مهلة إعداد دور المعلم",
    );
    if (error) throw new Error(`تعذر تثبيت دور المعلم: ${error.message}`);
    await AsyncStorage.removeItem(PENDING_ROLE_KEY);
    await AsyncStorage.removeItem(PENDING_ROLE_EMAIL_KEY);
  }, []);

  // Phone sign-in uses the same Supabase SMS OTP backend as the website
  // (signInWithOtp + verifyOtp). Saudi numbers only: +966 followed by the
  // local digits.
  const formatSaudiPhone = (input: string) => {
    const digits = input.replace(/\D/g, "").replace(/^0+/, "");
    const local = digits.startsWith("966") ? digits.slice(3).replace(/^0+/, "") : digits;
    return local ? `+966${local}` : "";
  };

  const sendPhoneOtp = useCallback(async (input: { phone: string; mode: 'login' | 'signup'; role?: 'student' | 'teacher'; fullName?: string }) => {
    if (!supabase) throw new Error(supabaseConfigError ?? "Supabase is not configured");
    const phone = formatSaudiPhone(input.phone);
    if (!/^\+9665\d{8}$/.test(phone)) throw new Error("أدخل رقم جوال سعودي صحيح يبدأ بـ 5");
    const isSignup = input.mode === "signup";
    if (isSignup && input.fullName && input.fullName.trim().length < 2) throw new Error("أدخل اسمك الكامل");
    const { error } = await withTimeout(
      supabase.auth.signInWithOtp({
        phone,
        options: {
          shouldCreateUser: isSignup,
          data: isSignup ? { full_name: input.fullName?.trim() || undefined, role: input.role ?? "student" } : undefined,
        },
      }),
      "انتهت مهلة إرسال الرمز",
    );
    if (error) {
      if (!isSignup && /signups? not allowed|user not found/i.test(error.message)) {
        throw new Error("لا يوجد حساب بهذا الرقم. أنشئ حسابًا جديدًا أولًا.");
      }
      throw new Error(error.message);
    }
  }, []);

  const verifyPhoneOtp = useCallback(async (input: { phone: string; code: string; mode: 'login' | 'signup'; role?: 'student' | 'teacher' }) => {
    if (!supabase) throw new Error(supabaseConfigError ?? "Supabase is not configured");
    const phone = formatSaudiPhone(input.phone);
    const isTeacherSignup = input.mode === "signup" && input.role === "teacher";
    authStateVersion.current += 1;
    if (isTeacherSignup) {
      await AsyncStorage.setItem(PENDING_ROLE_KEY, "teacher");
      await AsyncStorage.removeItem(PENDING_ROLE_EMAIL_KEY);
      deferSignedInUser.current = true;
    }
    const result = await withTimeout(supabase.auth.verifyOtp({ phone, token: input.code.trim(), type: "sms" }), "انتهت مهلة التحقق من الرمز");
    if (result.error || !result.data.user) {
      deferSignedInUser.current = false;
      await AsyncStorage.multiRemove([PENDING_ROLE_KEY, PENDING_ROLE_EMAIL_KEY]);
      throw new Error(result.error?.message ?? "رمز التحقق غير صحيح");
    }
    try {
      await completePendingRole(null);
    } finally {
      deferSignedInUser.current = false;
    }
    setSessionExpired(false);
    setUser(mapUser(result.data.user));
    setIsLoading(false);
  }, []);

  const loginWithGoogle = useCallback(async (role?: 'student' | 'teacher', isSignup = false) => {
    if (!supabase) throw new Error(supabaseConfigError ?? "Supabase is not configured");
    if (isSignup && role === "teacher") {
      await AsyncStorage.setItem(PENDING_ROLE_KEY, "teacher");
      deferSignedInUser.current = true;
      await AsyncStorage.removeItem(PENDING_ROLE_EMAIL_KEY);
    } else {
      await AsyncStorage.removeItem(PENDING_ROLE_KEY);
      await AsyncStorage.removeItem(PENDING_ROLE_EMAIL_KEY);
    }
    const redirectTo = getGoogleRedirectUri();
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo,
        scopes: "openid email profile",
        skipBrowserRedirect: Platform.OS !== "web",
      },
    });
    if (error) {
      deferSignedInUser.current = false;
      await AsyncStorage.multiRemove([PENDING_ROLE_KEY, PENDING_ROLE_EMAIL_KEY]);
      throw new Error(error.message);
    }
    if (Platform.OS === "web") return;
    try {
      const result = await withTimeout(
        WebBrowser.openAuthSessionAsync(data.url, redirectTo),
        "انتهت مهلة تسجيل الدخول عبر Google",
        OAUTH_BROWSER_TIMEOUT_MS,
      );
      if (result.type !== "success") throw new Error("تم إلغاء تسجيل الدخول");
      const callbackUrl = new URL(result.url);
      const callbackError = callbackUrl.searchParams.get("error_description") ?? callbackUrl.searchParams.get("error");
      if (callbackError) throw new Error(callbackError);
      const code = callbackUrl.searchParams.get("code");
      if (code) {
        const exchange = await withTimeout(
          supabase.auth.exchangeCodeForSession(code),
          "انتهت مهلة تأكيد جلسة Google",
        );
        let authenticatedUser = exchange.data.session?.user ?? null;
        if (exchange.error && !authenticatedUser) {
          // The callback route can receive the same PKCE code at the same
          // time as this browser session. If the other path redeemed it
          // successfully, keep using that resulting session.
          const currentSession = await withTimeout(
            supabase.auth.getSession(),
            "انتهت مهلة قراءة جلسة Google",
          );
          authenticatedUser = currentSession.data.session?.user ?? null;
          if (!authenticatedUser) throw new Error(exchange.error.message);
        }
        await completePendingRole(authenticatedUser?.email);
        if (authenticatedUser) {
          deferSignedInUser.current = false;
          setUser(mapUser(authenticatedUser));
          setIsLoading(false);
        }
        return;
      }
      const accessToken = callbackUrl.hash.match(/(?:^|&)access_token=([^&]+)/)?.[1];
      const refreshToken = callbackUrl.hash.match(/(?:^|&)refresh_token=([^&]+)/)?.[1];
      if (accessToken && refreshToken) {
        const session = await withTimeout(
          supabase.auth.setSession({
            access_token: decodeURIComponent(accessToken),
            refresh_token: decodeURIComponent(refreshToken),
          }),
          "انتهت مهلة تأكيد جلسة Google",
        );
        if (session.error) throw new Error(session.error.message);
        await completePendingRole(session.data.session?.user.email);
        if (session.data.session?.user) {
          deferSignedInUser.current = false;
          setUser(mapUser(session.data.session.user));
          setIsLoading(false);
        }
        return;
      }
      throw new Error("لم تصل استجابة تسجيل الدخول من المنصة");
    } catch (error) {
      deferSignedInUser.current = false;
      setIsLoading(false);
      await AsyncStorage.multiRemove([PENDING_ROLE_KEY, PENDING_ROLE_EMAIL_KEY]);
      throw error;
    } finally {
      WebBrowser.dismissBrowser();
    }
  }, [completePendingRole]);

  // Sign in with Apple (App Review Guideline 4.8). iOS only. Uses the native
  // Apple sheet, then exchanges the Apple identity token with Supabase.
  // Needs Apple provider enabled in Supabase Auth (server setting, not done).
  const loginWithApple = useCallback(async (role?: 'student' | 'teacher', isSignup = false) => {
    if (!supabase) throw new Error(supabaseConfigError ?? "Supabase is not configured");
    if (Platform.OS !== "ios") throw new Error("Sign in with Apple is available on iOS only");
    if (!(await AppleAuthentication.isAvailableAsync())) throw new Error("Sign in with Apple is not available on this device");
    if (isSignup && role === "teacher") {
      await AsyncStorage.setItem(PENDING_ROLE_KEY, "teacher");
      deferSignedInUser.current = true;
      await AsyncStorage.removeItem(PENDING_ROLE_EMAIL_KEY);
    } else {
      await AsyncStorage.removeItem(PENDING_ROLE_KEY);
      await AsyncStorage.removeItem(PENDING_ROLE_EMAIL_KEY);
    }
    try {
      const rawNonce = Array.from(Crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
      const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
      let credential: AppleAuthentication.AppleAuthenticationCredential;
      try {
        credential = await AppleAuthentication.signInAsync({
          requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
          nonce: hashedNonce,
        });
      } catch (error) {
        if ((error as { code?: string }).code === "ERR_REQUEST_CANCELED") throw new Error("تم إلغاء تسجيل الدخول");
        throw error;
      }
      if (!credential.identityToken) throw new Error("لم يصل رمز الهوية من Apple");
      const result = await withTimeout(
        supabase.auth.signInWithIdToken({ provider: "apple", token: credential.identityToken, nonce: rawNonce }),
        "انتهت مهلة تأكيد جلسة Apple",
      );
      if (result.error) throw new Error(result.error.message);
      const authenticatedUser = result.data.session?.user ?? null;
      await completePendingRole(authenticatedUser?.email);
      if (authenticatedUser) {
        deferSignedInUser.current = false;
        setUser(mapUser(authenticatedUser));
        setIsLoading(false);
      }
    } catch (error) {
      deferSignedInUser.current = false;
      setIsLoading(false);
      await AsyncStorage.multiRemove([PENDING_ROLE_KEY, PENDING_ROLE_EMAIL_KEY]);
      throw error;
    }
  }, [completePendingRole]);

  const completePasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
  }, []);
  const beginPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(true);
  }, []);

  const retrySessionRestore = useCallback(async () => {
    if (!supabase) return false;
    authStateVersion.current += 1;
    const restoreVersion = authStateVersion.current;
    setIsLoading(true);
    try {
      const { data, error } = await withTimeout(
        supabase.auth.getSession(),
        "انتهت مهلة استعادة الجلسة",
      );
      if (error) throw error;
      if (authStateVersion.current !== restoreVersion) {
        return Boolean(data.session?.user);
      }
      const restoredUser = data.session?.user ? mapUser(data.session.user) : null;
      setUser(restoredUser);
      setIsLoading(false);
      return Boolean(restoredUser);
    } catch (error) {
      // A timeout or storage/network failure does not prove the user signed out.
      // Keep the sign-in form hidden and let the user retry without losing the
      // persisted Supabase session.
      if (authStateVersion.current === restoreVersion) setIsLoading(true);
      throw error;
    }
  }, []);

  const logout = useCallback(async () => {
    // Update the UI immediately. Local auth cleanup must not hold the user
    // inside the account screen while SecureStore or the network responds.
    authStateVersion.current += 1;
    explicitSignOut.current = true;
    setSessionExpired(false);
    setUser(null);
    // Push-token cleanup is best-effort and must not block signing out.
    if (supabase) {
      void unregisterPushToken().catch(() => undefined);
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error && error.message !== "Auth session missing!") {
        console.warn("[auth] Local sign-out cleanup failed:", error.message);
      }
    }
  }, []);

  return <AuthContext.Provider value={{ user, isLoading, isAuthenticated: !!user, isPasswordRecovery, sessionExpired, beginPasswordRecovery, retrySessionRestore, login, sendPhoneOtp, verifyPhoneOtp, loginWithGoogle, loginWithApple, completePendingRole, completePasswordRecovery, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}