import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { createClient } from "@supabase/supabase-js";
import { isProfileUiTestMode } from "./profileTestPolicy";
import { createChunkedSecureStorage } from "./chunkedSecureStorage";
import { noteNetworkSuccess } from "./networkStatus";
import { createResilientFetch } from "./resilientFetch";

// Any successful API response proves the network works; clear the offline
// banner immediately instead of waiting for the next health probe. Keep-alive
// reuse was rolled back (alwaysFresh): devices hung on half-open pooled
// sockets after idle periods, leaving whole data sections on a spinner. Every
// request again sends Connection: close, the pre-OTA behavior.
const fetchMarkingOnline = createResilientFetch((input: any, init?: any) => fetch(input, init), { onSuccess: noteNetworkSuccess, alwaysFresh: true }) as typeof fetch;

export const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "https://ajyalalmaerifa.com";
export const supabasePublishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const profileUiTestMode = isProfileUiTestMode(
  __DEV__,
  Platform.OS,
  process.env.EXPO_PUBLIC_PROFILE_TEST_MODE,
);

const nativeSecureStorage = createChunkedSecureStorage(SecureStore);
export const secureStorage = Platform.OS === "web"
  ? AsyncStorage
  : nativeSecureStorage;

export const supabase = !profileUiTestMode && supabasePublishableKey
  ? createClient(supabaseUrl, supabasePublishableKey, {
      auth: {
        storage: secureStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: Platform.OS === "web",
        flowType: "pkce",
      },
      realtime: {
        heartbeatIntervalMs: 15_000,
        timeout: 20_000,
      },
      global: {
        fetch: fetchMarkingOnline,
      },
    })
  : null;

export const supabaseConfigError = supabasePublishableKey
  ? null
  : "تعذر إعداد اتصال المنصة. أضف مفتاح Supabase القابل للنشر إلى بيئة التطبيق.";
/** Default supabase-js storage key: sb-<first host label>-auth-token. */
export const supabaseAuthStorageKey = (() => {
  try {
    return `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`;
  } catch {
    return null;
  }
})();
