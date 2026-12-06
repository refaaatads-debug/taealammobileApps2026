import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, AppState, Image, Modal, Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import CertificatePdfDocument from "@/components/CertificatePdfDocument";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Header, Icon, Screen } from "@/components/AjyalUI";
import { useColors } from "@/hooks/useColors";
import { useAjyal } from "@/hooks/useAjyal";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import PhoneChangeCodePrompt from "@/components/PhoneChangeCodePrompt";
import {
  confirmPhoneChange,
  currentAuthPhoneLocal,
  isDuplicatePhoneError,
  isValidSaudiMobile,
  localPhoneDigits,
  startPhoneChangeVerification,
  type PhoneAuthClient,
} from "@/lib/phoneChangeVerification";
import { withTimeout } from "@/lib/asyncTimeout";
import { PRIVATE_FILE_REFRESH_MS } from "@/lib/privateFiles";
import { useAppPreferences } from "@/contexts/AppPreferencesContext";
import ProfileInPersonSection from "@/components/ProfileInPersonSection";
import BuildStamp from "@/components/BuildStamp";
import {
  deleteTeacherCertificate,
  getCertificateOpenUrl,
  loadProfileData,
  restoreMissingTeacherCertificateFile,
  saveProfileData,
  uploadTeacherCertificate,
  type ProfileDataClient,
  type ProfileRole,
} from "@/lib/profilePersistence";

type Row = Record<string, unknown>;
type Subject = { id: string; name: string };
type Attachment = { name: string; uri: string; mimeType?: string | null };
type CertificateViewerState = {
  id: string;
  name: string;
  fileName: string;
  ownerId: string | undefined;
  expiresAt: number;
  kind: "image" | "pdf" | "unsupported";
  url: string | null;
};
type ProfileTestHarness = {
  session: {
    user: { id: string; email: string };
    role: ProfileRole;
  };
  client: ProfileDataClient;
};
const STAGES = ["رياض الأطفال", "الابتدائية", "المتوسطة", "الثانوية", "قدرات", "تحصيلي"];
// A hung account-details load (e.g. a revoked session that never settles)
// must surface the retry UI instead of an endless spinner.
const PROFILE_LOAD_TIMEOUT_MS = 15_000;
const WEEK_DAYS = [
  { key: "sunday", ar: "الأحد", en: "Sunday" },
  { key: "monday", ar: "الإثنين", en: "Monday" },
  { key: "tuesday", ar: "الثلاثاء", en: "Tuesday" },
  { key: "wednesday", ar: "الأربعاء", en: "Wednesday" },
  { key: "thursday", ar: "الخميس", en: "Thursday" },
  { key: "friday", ar: "الجمعة", en: "Friday" },
  { key: "saturday", ar: "السبت", en: "Saturday" },
];
const STAGE_TRANSLATIONS: Record<string, string> = {
  "رياض الأطفال": "Kindergarten",
  "الابتدائية": "Elementary",
  "المتوسطة": "Middle school",
  "الثانوية": "High school",
  "قدرات": "Qudurat",
  "تحصيلي": "Tahseeli",
};

function certificateContentKind(fileName: string): CertificateViewerState["kind"] {
  const normalized = fileName.split(/[?#]/, 1)[0].toLowerCase();
  if (/\.pdf$/i.test(normalized)) return "pdf";
  if (/\.(png|jpe?g|webp|gif)$/i.test(normalized)) return "image";
  return "unsupported";
}

function message(error: unknown, fallback: string): string {
  return error && typeof error === "object" && "message" in error && typeof error.message === "string" ? error.message : fallback;
}

function InlineRetryNotice({
  testID,
  retryTestID,
  message: errorMessage,
  retryLabel,
  direction,
  disabled,
  onRetry,
}: {
  testID: string;
  retryTestID: string;
  message: string;
  retryLabel: string;
  direction: "rtl" | "ltr";
  disabled?: boolean;
  onRetry: () => void;
}) {
  const colors = useColors();
  const isRTL = direction === "rtl";
  return (
    <View
      testID={testID}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[
        styles.errorNotice,
        {
          backgroundColor: colors.card,
          borderColor: colors.destructive,
          flexDirection: isRTL ? "row-reverse" : "row",
        },
      ]}
    >
      <Text style={[styles.errorMessage, { color: colors.destructive, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>
        {errorMessage}
      </Text>
      <Pressable
        testID={retryTestID}
        accessibilityRole="button"
        disabled={disabled}
        onPress={onRetry}
        style={[styles.errorRetry, { backgroundColor: colors.destructive, opacity: disabled ? 0.6 : 1 }]}
      >
        <Text style={[styles.errorRetryText, { color: colors.primaryForeground }]}>{retryLabel}</Text>
      </Pressable>
    </View>
  );
}

export default function ProfileScreen({ testHarness }: { testHarness?: ProfileTestHarness } = {}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { t, direction } = useAppPreferences();
  const isRTL = direction === "rtl";
  const auth = useAuth();
  const ajyal = useAjyal();
  const user = testHarness?.session.user ?? auth.user;
  const role = testHarness?.session.role ?? ajyal.role;
  const userId = user?.id;
  const profile = testHarness
    ? {
        displayName: testHarness.session.user.email,
        email: testHarness.session.user.email,
        roleLabel: testHarness.session.role === "teacher" ? "معلم" : "طالب",
        teacherApproved: true,
      }
    : ajyal.profile;
  const retryProfile = testHarness ? async () => {} : ajyal.retryProfile;
  const profileClient = testHarness?.client ?? supabase;
  const performLogout = testHarness ? async () => {} : ajyal.logout;
  const teacher = role === "teacher";
  const [loading, setLoading] = useState(true);
  const [dataLoaded, setDataLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [showLogoutConfirmation, setShowLogoutConfirmation] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [profileSaveError, setProfileSaveError] = useState<string | null>(null);
  const [profileRefreshError, setProfileRefreshError] = useState<string | null>(null);
  const [refreshingProfile, setRefreshingProfile] = useState(false);
  const [teacherProfileId, setTeacherProfileId] = useState<string | null>(null);
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [savedPhone, setSavedPhone] = useState("");
  const [phoneVerify, setPhoneVerify] = useState<string | null>(null);
  const [phoneVerifyError, setPhoneVerifyError] = useState<string | null>(null);
  const [phoneVerifying, setPhoneVerifying] = useState(false);
  const [studentStage, setStudentStage] = useState("");
  const [notifyBefore, setNotifyBefore] = useState(true);
  const [notifyAfter, setNotifyAfter] = useState(true);
  const [notifyExpiry, setNotifyExpiry] = useState(true);
  const [bio, setBio] = useState("");
  const [yearsExperience, setYearsExperience] = useState("");
  const [nationality, setNationality] = useState("");
  const [availableFrom, setAvailableFrom] = useState("");
  const [availableTo, setAvailableTo] = useState("");
  const [availableDays, setAvailableDays] = useState<string[]>([]);
  const [bankName, setBankName] = useState("");
  const [iban, setIban] = useState("");
  const [accountHolder, setAccountHolder] = useState("");
  const [teachingStages, setTeachingStages] = useState<string[]>([]);
  const [gender, setGender] = useState<"male" | "female" | "">("");
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [selectedSubject, setSelectedSubject] = useState<string | null>(null);
  const [certificates, setCertificates] = useState<Row[]>([]);
  const [certificateName, setCertificateName] = useState("");
  const [certificateFile, setCertificateFile] = useState<Attachment | null>(null);
  const [certificateUploadTimestamp, setCertificateUploadTimestamp] = useState<number | null>(null);
  const [certificateUploadError, setCertificateUploadError] = useState<string | null>(null);
  const [certificateOpenError, setCertificateOpenError] = useState<{ id: string; message: string; canRestore?: boolean } | null>(null);
  const [openingCertificateId, setOpeningCertificateId] = useState<string | null>(null);
  const [restoringCertificateId, setRestoringCertificateId] = useState<string | null>(null);
  const [certificateViewerState, setCertificateViewer] = useState<CertificateViewerState | null>(null);
  const certificateRequest = useRef(0);
  const certificateOwner = useRef(userId);
  certificateOwner.current = userId;
  useEffect(() => () => { certificateRequest.current += 1; }, []);
  const certificateViewer = certificateViewerState && certificateViewerState.ownerId === userId
    && Date.now() < certificateViewerState.expiresAt ? certificateViewerState : null;
  useEffect(() => {
    certificateRequest.current += 1;
    setCertificateViewer(null);
    if (!supabase || testHarness) return;
    const { data } = supabase.auth.onAuthStateChange(() => { certificateRequest.current += 1; setCertificateViewer(null); });
    return () => data.subscription.unsubscribe();
  }, [userId, testHarness]);
  useEffect(() => {
    if (!certificateViewerState) return;
    // Drop bearer URLs before expiry. Reopening always signs again.
    const timer = setTimeout(() => setCertificateViewer(null), Math.max(0, certificateViewerState.expiresAt - Date.now()));
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") setCertificateViewer(null);
    });
    return () => { clearTimeout(timer); listener.remove(); };
  }, [certificateViewerState]);
  const [certificatePdfLoading, setCertificatePdfLoading] = useState(false);
  const [certificatePdfError, setCertificatePdfError] = useState(false);
  const [certificatePdfAttempt, setCertificatePdfAttempt] = useState(0);
  const [certificateDeleteError, setCertificateDeleteError] = useState<{ id: string; message: string } | null>(null);
  const [deletingCertificateId, setDeletingCertificateId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    setDataLoaded(false);
    setLoadError(false);
    if (!profileClient || !userId || (role !== "student" && role !== "teacher")) {
      setLoading(false);
      setLoadError(true);
      return;
    }
    setLoading(true);
    try {
      const data = await withTimeout(
        loadProfileData(
          profileClient as unknown as ProfileDataClient,
          userId,
          role as ProfileRole,
        ),
        PROFILE_LOAD_TIMEOUT_MS,
        "profile-load-timeout",
      );
      setFullName(data.fullName);
      setPhone(data.phone);
      setSavedPhone(data.phone);
      setStudentStage(data.studentStage);
      setNotifyBefore(data.notifyBefore);
      setNotifyAfter(data.notifyAfter);
      setNotifyExpiry(data.notifyExpiry);
      setTeacherProfileId(data.teacherProfileId);
      setBio(data.bio);
      setYearsExperience(data.yearsExperience);
      setNationality(data.nationality);
      setAvailableFrom(data.availableFrom);
      setAvailableTo(data.availableTo);
      setAvailableDays(data.availableDays);
      setBankName(data.bankName);
      setIban(data.iban);
      setAccountHolder(data.accountHolder);
      setTeachingStages(data.teachingStages);
      setGender(data.gender);
      setSelectedSubject(data.selectedSubject);
      setSubjects(data.subjects);
      setCertificates(data.certificates);
      setDataLoaded(true);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [profileClient, role, userId]);

  useEffect(() => { void load(); }, [load]);

  const openLogoutConfirmation = () => {
    if (loggingOut) return;
    setLogoutError(null);
    setShowLogoutConfirmation(true);
  };

  const cancelLogout = () => {
    if (loggingOut) return;
    setShowLogoutConfirmation(false);
    setLogoutError(null);
  };

  const confirmLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError(null);
    try {
      await performLogout();
      setShowLogoutConfirmation(false);
      setLoggingOut(false);
    } catch {
      setLoggingOut(false);
      setLogoutError(t("تعذر تسجيل الخروج. تحقق من الاتصال ثم حاول مرة أخرى.", "Could not sign out. Check your connection and retry."));
    }
  };

  const save = async () => {
    if (!profileClient || !user || saving || !dataLoaded || (role !== "student" && role !== "teacher")) return;
    if (!fullName.trim()) {
       Alert.alert(t("الاسم مطلوب", "Name required"), t("أدخل الاسم الكامل قبل الحفظ.", "Enter your full name before saving."));
      return;
    }
    if (teacher && !gender) {
      Alert.alert(t("الحقل مطلوب", "Required field"), t("اختر معلم أو معلمة قبل الحفظ.", "Choose male or female teacher before saving."));
      return;
    }
    const pendingLocal = localPhoneDigits(phone);
    if (pendingLocal && pendingLocal !== localPhoneDigits(savedPhone) && !isValidSaudiMobile(pendingLocal)) {
      Alert.alert(t("رقم غير صحيح", "Invalid number"), t("أدخل رقم جوال سعودي صحيح يبدأ بـ 5", "Enter a valid Saudi mobile number starting with 5"));
      return;
    }
    setProfileSaveError(null);
    setProfileRefreshError(null);
    setSaving(true);
    try {
      await saveProfileData(
        profileClient as unknown as ProfileDataClient,
        user.id,
        role as ProfileRole,
        teacherProfileId,
        {
          fullName,
          phone: savedPhone,
          studentStage,
          notifyBefore,
          notifyAfter,
          notifyExpiry,
          bio,
          yearsExperience,
          nationality,
          availableFrom,
          availableTo,
           availableDays,
          bankName,
          iban,
          accountHolder,
          teachingStages,
          gender,
          selectedSubject,
        },
      );
      // The new phone is written to the profile only after it proves itself by
      // SMS code, so the verified number becomes the login phone.
      if (pendingLocal && pendingLocal !== localPhoneDigits(savedPhone) && supabase) {
        const authLocal = await currentAuthPhoneLocal(supabase as unknown as PhoneAuthClient);
        if (authLocal === pendingLocal) {
          await persistVerifiedPhone(pendingLocal);
        } else {
          await startPhoneChangeVerification(supabase as unknown as PhoneAuthClient, pendingLocal);
          setPhoneVerifyError(null);
          setPhoneVerify(pendingLocal);
          return;
        }
      }
      try {
        await retryProfile();
        Alert.alert(t("تم الحفظ", "Saved"), t("تم تحديث بيانات حسابك بنجاح.", "Your account details were updated successfully."));
      } catch (error) {
        setProfileRefreshError(message(error, t("تم حفظ التعديلات، لكن تعذر تحديث بيانات الحساب المعروضة.", "Your changes were saved, but the account summary could not be refreshed.")));
      }
    } catch (error) {
      setProfileSaveError(message(error, t("تعذر حفظ البيانات. احتفظنا بالتعديلات؛ أعد المحاولة.", "Could not save details. Your edits are still here; please retry.")));
    } finally {
      setSaving(false);
    }
  };

  /** Writes the phone to the profile after the number verified by SMS code. */
  const persistVerifiedPhone = async (localDigits: string) => {
    if (!supabase || !user) return;
    const { error } = await supabase.from("profiles").update({ phone: `966${localDigits}` }).eq("user_id", user.id);
    if (error) throw new Error(error.message);
    setSavedPhone(`966${localDigits}`);
  };

  const confirmNewPhone = async (code: string) => {
    if (!phoneVerify || !supabase || !user || phoneVerifying) return;
    setPhoneVerifying(true);
    setPhoneVerifyError(null);
    try {
      await confirmPhoneChange(supabase as unknown as PhoneAuthClient, phoneVerify, code);
      await persistVerifiedPhone(phoneVerify);
      setPhoneVerify(null);
      try { await retryProfile(); } catch { /* summary refresh is best-effort */ }
      Alert.alert(t("تم تأكيد الرقم", "Number confirmed"), t("أصبح هذا الرقم هو رقم تسجيل الدخول لحسابك.", "This number is now the sign-in number for your account."));
    } catch (error) {
      const m = message(error, "");
      setPhoneVerifyError(
        isDuplicatePhoneError(m)
          ? t("رقم الجوال مسجل في حساب آخر", "This number is registered to another account")
          : /invalid|expired|token|otp/i.test(m)
            ? t("الرمز غير صحيح أو منتهي. أعد المحاولة.", "The code is wrong or expired. Try again.")
            : t("تعذر التحقق من الرمز. حاول مرة أخرى.", "Could not verify the code. Try again."),
      );
    } finally {
      setPhoneVerifying(false);
    }
  };

  const cancelPhoneVerify = () => {
    if (phoneVerifying) return;
    setPhoneVerify(null);
    setPhoneVerifyError(null);
  };

  const retryProfileRefresh = async () => {
    if (refreshingProfile) return;
    setRefreshingProfile(true);
    try {
      await retryProfile();
      setProfileRefreshError(null);
    } catch (error) {
      setProfileRefreshError(message(error, t("تعذر تحديث بيانات الحساب المعروضة.", "The account summary could not be refreshed.")));
    } finally {
      setRefreshingProfile(false);
    }
  };

  const pickCertificate = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];
        setCertificateFile({ name: asset.name, uri: asset.uri, mimeType: asset.mimeType });
        setCertificateUploadTimestamp(null);
        setCertificateUploadError(null);
      }
    } catch (error) {
      setCertificateUploadError(message(error, t("تعذر اختيار الملف. حاول مرة أخرى.", "Could not choose the file. Please try again.")));
    }
  };

  const uploadCertificate = async () => {
    if (!profileClient || !user || uploading || !certificateName.trim() || !certificateFile) {
       Alert.alert(t("بيانات غير مكتملة", "Incomplete details"), t("أدخل اسم الشهادة واختر ملفاً.", "Enter the certificate name and choose a file."));
      return;
    }
    setCertificateUploadError(null);
    setUploading(true);
    const uploadTimestamp = certificateUploadTimestamp ?? Date.now();
    if (certificateUploadTimestamp === null) setCertificateUploadTimestamp(uploadTimestamp);
    try {
      const bytes = await (await fetch(certificateFile.uri)).arrayBuffer();
      const refreshed = await uploadTeacherCertificate(
        profileClient as unknown as ProfileDataClient,
        user.id,
        certificateName,
        certificateFile.name,
        certificateFile.mimeType,
        bytes,
        uploadTimestamp,
      );
      setCertificateName("");
      setCertificateFile(null);
      setCertificateUploadTimestamp(null);
      setCertificates(refreshed);
      Alert.alert(t("تم رفع الشهادة", "Certificate uploaded"), t("أضيفت الشهادة إلى ملف المعلم.", "The certificate was added to your teacher profile."));
    } catch (error) {
      setCertificateUploadError(message(error, t("تعذر رفع الشهادة. احتفظنا بالاسم والملف؛ أعد المحاولة.", "Could not upload the certificate. The name and file are still here; please retry.")));
    } finally {
      setUploading(false);
    }
  };

  const deleteCertificate = async (id: string, fileUrl?: string) => {
    if (!profileClient || deletingCertificateId) return;
    setCertificateDeleteError(null);
    setDeletingCertificateId(id);
    try {
      await deleteTeacherCertificate(profileClient as unknown as ProfileDataClient, id, fileUrl);
      setCertificates((current) => current.filter((item) => String(item.id) !== id));
    } catch (error) {
      setCertificateDeleteError({
        id,
        message: message(error, t("تعذر حذف الشهادة. احتفظنا بباقي التعديلات؛ أعد المحاولة.", "Could not delete the certificate. Your other edits are still here; please retry.")),
      });
    } finally {
      setDeletingCertificateId(null);
    }
  };

  const restoreCertificate = async (id: string, fileUrl: string, fileName: string, displayName: string) => {
    if (restoringCertificateId) return;
    const request = ++certificateRequest.current;
    setRestoringCertificateId(id);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: false,
        // Use the broad Android image filter; some device file providers do not
        // launch when given a list of individual MIME types.
        type: "image/*",
      });
      if (picked.canceled || !picked.assets[0]) return;

      const asset = picked.assets[0];
      if (!profileClient || !user) {
        throw new Error(t("تعذر التحقق من جلسة الحساب. أغلق هذه الشاشة وأعد فتحها قبل استعادة الشهادة.", "Could not verify your account session. Reopen this screen before restoring the certificate."));
      }
      const bytes = await (await fetch(asset.uri)).arrayBuffer();
      await restoreMissingTeacherCertificateFile(
        profileClient as unknown as ProfileDataClient,
        user.id,
        fileUrl,
        asset.name,
        asset.mimeType,
        bytes,
      );
      const signedAt = Date.now();
      const url = await getCertificateOpenUrl(profileClient as unknown as ProfileDataClient, fileUrl);
      setCertificateOpenError(null);
      if (certificateOwner.current === userId && request === certificateRequest.current) setCertificateViewer({ id, name: displayName, fileName, kind: "image", url, ownerId: userId, expiresAt: signedAt + PRIVATE_FILE_REFRESH_MS });
    } catch (error) {
      setCertificateOpenError({
        id,
        message: message(error, t("تعذرت استعادة ملف الشهادة. اختر صورة JPG أو PNG أو WebP لا يتجاوز حجمها 10 ميغابايت.", "Could not restore the certificate. Choose a JPG, PNG, or WebP image up to 10 MB.")),
        canRestore: true,
      });
    } finally {
      setRestoringCertificateId(null);
    }
  };

  const openCertificate = async (id: string, fileUrl: string, fileName: string, displayName: string) => {
    if (openingCertificateId) return;
    setCertificateOpenError(null);
    const request = ++certificateRequest.current;
    setOpeningCertificateId(id);
    try {
      const kind = certificateContentKind(fileName || fileUrl);
      const signedAt = Date.now();
      const url = kind === "image" || kind === "pdf"
        ? await getCertificateOpenUrl(profileClient as unknown as ProfileDataClient | null, fileUrl)
        : null;
      if (kind === "pdf") {
        setCertificatePdfLoading(true);
        setCertificatePdfError(false);
        setCertificatePdfAttempt(0);
      }
      if (certificateOwner.current === userId && request === certificateRequest.current) setCertificateViewer({ id, name: displayName, fileName, kind, url, ownerId: userId, expiresAt: signedAt + PRIVATE_FILE_REFRESH_MS });
    } catch (error) {
      const detail = message(error, t("تعذر فتح الشهادة. أعد المحاولة.", "Could not open the certificate. Please try again."));
      const canRestore = /object not found|file not found|no such object/i.test(detail);
      setCertificateOpenError({
        id,
        message: canRestore
          ? t("ملف الشهادة غير موجود في التخزين. اختر الصورة الأصلية لإعادتها إلى السجل.", "The certificate image is missing from storage. Choose the original image to restore it.")
          : detail,
        canRestore,
      });
    } finally {
      setOpeningCertificateId(null);
    }
  };

  return (
    <>
    <Screen animateContent={false}>
       <Header avatarText={profile?.displayName?.slice(0, 1)} eyebrow={t("مساحتك الشخصية", "Your personal space")} title={t("حسابي", "Profile")} onBell={() => router.push("/notifications")} />
         <View style={[styles.hero, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: isRTL ? "row" : "row-reverse", shadowColor: colors.primary }]}>
           <View style={[styles.heroGlow, { backgroundColor: colors.navySoft, pointerEvents: "none" }]} />
           <View style={[styles.heroGlowSecondary, { backgroundColor: colors.tealSoft, pointerEvents: "none" }]} />
           <View style={[styles.heroAccent, { backgroundColor: colors.primary, pointerEvents: "none" }]} />
           <View style={[styles.avatar, { backgroundColor: colors.primary }]}>
             <Icon name={role === "student" ? "book-open" : "briefcase"} size={28} color={colors.primaryForeground} />
          </View>
          <View style={[styles.heroCopy, { alignItems: isRTL ? "flex-end" : "flex-start" }]}>
             <Text style={[styles.heroEyebrow, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{t("ملف الحساب", "Account profile")}</Text>
             <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.heroName, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{profile?.displayName ?? "—"}</Text>
            <View style={[styles.heroMetaRow, { flexDirection: isRTL ? "row-reverse" : "row" }]}>
               <View style={[styles.rolePill, { backgroundColor: colors.tealSoft }]}>
                 <Text style={[styles.rolePillText, { color: colors.teal, writingDirection: direction }]}>{profile?.roleLabel === "طالب" ? t("طالب", "Student") : profile?.roleLabel === "معلم" ? t("معلم", "Teacher") : profile?.roleLabel}</Text>
              </View>
               <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.heroMeta, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{profile?.email}</Text>
            </View>
            {teacher ? (
              <View
                testID="teacher-identity-card"
                style={[styles.heroStatus, { backgroundColor: profile?.teacherApproved === true ? colors.tealSoft : colors.goldSoft }]}
              >
                <Icon name={profile?.teacherApproved === true ? "check-circle" : "clock"} size={13} color={profile?.teacherApproved === true ? colors.teal : colors.accentForeground} />
                <Text style={[styles.heroStatusText, { color: profile?.teacherApproved === true ? colors.teal : colors.accentForeground, writingDirection: direction }]}>
                  {profile?.teacherApproved === true ? t("حساب معتمد", "Verified account") : t("قيد المراجعة", "Under review")}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
        <View style={[styles.intro, { flexDirection: isRTL ? "row" : "row-reverse" }]}>
          <View style={[styles.introCopy, { alignItems: isRTL ? "flex-end" : "flex-start" }]}>
            <Text style={[styles.introTitle, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{t("تفاصيل الحساب", "Account details")}</Text>
            <Text style={[styles.introDescription, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>
              {teacher ? t("بياناتك المهنية والشخصية في مكان واحد.", "Your professional and personal details in one place.") : t("بياناتك الدراسية وتفضيلاتك، بكل وضوح.", "Your study details and preferences, clearly organized.")}
            </Text>
          </View>
          <View style={[styles.introTag, { backgroundColor: colors.muted }]}>
            <Text style={[styles.introTagText, { color: colors.mutedForeground, writingDirection: direction }]}>
              {teacher ? t("٤ أقسام مهنية", "4 professional sections") : t("ملفك الدراسي", "Your study profile")}
            </Text>
          </View>
        </View>
      {loading ? <View style={styles.center}><ActivityIndicator color={colors.teal} /></View> : loadError ? (
        <View testID="profile-load-error" style={styles.center}>
          <Text style={[styles.introDescription, { color: colors.mutedForeground, textAlign: "center" }]}>
            {t("تعذر تحميل بيانات الحساب. لم نعرض نموذجاً فارغاً حتى لا تُستبدل بياناتك السابقة.", "Your account details could not be loaded. The empty form is hidden to protect saved data.")}
          </Text>
          <Pressable testID="reload-profile" onPress={() => void load()} style={[styles.action, { backgroundColor: colors.primary }]}>
            <Text style={[styles.actionText, { color: colors.primaryForeground }]}>{t("إعادة المحاولة", "Try again")}</Text>
          </Pressable>
        </View>
      ) : (
        <>
            <ProfileSection number="٠١" defaultExpanded title={t("بياناتك الشخصية", "Your personal details")} hint={t("معلومات التواصل المرتبطة بحسابك", "Contact information linked to your account")} icon="user">
              <FormCard>
              <Field testID="profile-full-name" label={t("الاسم الكامل", "Full name")} value={fullName} onChangeText={setFullName} placeholder={t("الاسم كما يظهر في المنصة", "Name as shown on the platform")} />
              <Field testID="profile-phone" label={t("رقم الجوال", "Phone number")} value={phone} onChangeText={setPhone} placeholder="05xxxxxxxx" keyboardType="phone-pad" />
              <Field label={t("البريد الإلكتروني", "Email")} value={profile?.email ?? ""} editable={false} />
              </FormCard>
            </ProfileSection>

          {!teacher && !testHarness && user?.id ? <ProfileInPersonSection key={`student-address-${user.id}`} number="٠٢" role="student" userId={user.id} /> : null}
          {teacher ? <>
            <ProfileSection number="٠٢" title={t("ملفك التعليمي", "Your teaching profile")} hint={t("عرّف الطلاب بخبرتك ومواعيدك", "Introduce students to your experience and availability")} icon="book-open">
              <FormCard>
               <Field testID="teacher-bio" label={t("نبذة عنك وخبراتك", "About you and your experience")} value={bio} onChangeText={setBio} multiline placeholder={t("اكتب نبذة عن خبرتك التعليمية", "Tell students about your teaching experience")} />
               <Field testID="teacher-years-experience" label={t("سنوات الخبرة", "Years of experience")} value={yearsExperience} onChangeText={setYearsExperience} keyboardType="number-pad" />
               <Field testID="teacher-nationality" label={t("الجنسية", "Nationality")} value={nationality} onChangeText={setNationality} />
               <View style={styles.pair}><View style={styles.half}><Field testID="teacher-available-to" label={t("متاح إلى", "Available until")} value={availableTo} onChangeText={setAvailableTo} placeholder="20:00" /></View><View style={styles.half}><Field testID="teacher-available-from" label={t("متاح من", "Available from")} value={availableFrom} onChangeText={setAvailableFrom} placeholder="08:00" /></View></View>
                <ChoiceGroup testID="teacher-available-days" label={t("أيام التوفر الأسبوعية", "Weekly availability")} options={WEEK_DAYS.map((day) => t(day.ar, day.en))} selected={WEEK_DAYS.filter((day) => availableDays.includes(day.key)).map((day) => t(day.ar, day.en))} onToggle={(label) => { const day = WEEK_DAYS.find((item) => t(item.ar, item.en) === label); if (day) setAvailableDays((current) => current.includes(day.key) ? current.filter((value) => value !== day.key) : [...current, day.key]); }} />
               <ChoiceGroup testID="teacher-subject" label={t("التخصص (اختر تخصصاً واحداً)", "Subject (choose one)")} options={subjects.map((item) => item.name)} selected={subjects.filter((item) => item.id === selectedSubject).map((item) => item.name)} onToggle={(name) => { const chosen = subjects.find((item) => item.name === name); setSelectedSubject(chosen?.id === selectedSubject ? null : chosen?.id ?? null); }} single />
               <ChoiceGroup testID="teacher-gender" label={t("أنت معلم أم معلمة؟ (إلزامي)", "Are you a male or female teacher? (required)")} options={[t("معلم", "Male teacher"), t("معلمة", "Female teacher")]} selected={gender ? [gender === "female" ? t("معلمة", "Female teacher") : t("معلم", "Male teacher")] : []} onToggle={(label) => setGender(label === t("معلمة", "Female teacher") ? "female" : "male")} single />
               <ChoiceGroup testID="teacher-stage" label={t("المراحل التي تدرّسها", "Stages you teach")} options={STAGES} selected={teachingStages} onToggle={(stage) => setTeachingStages((current) => current.includes(stage) ? current.filter((item) => item !== stage) : [...current, stage])} />
              </FormCard>
            </ProfileSection>

            {!testHarness && user?.id ? <ProfileInPersonSection key={`teacher-address-${user.id}`} number="٠٣" role="teacher" userId={user.id} /> : null}
            <ProfileSection number="٠٤" title={t("البيانات البنكية", "Bank details")} hint={t("لتسهيل معالجة طلبات السحب", "For withdrawal processing")} icon="credit-card">
              <FormCard>
               <Field testID="teacher-bank-name" label={t("اسم البنك", "Bank name")} value={bankName} onChangeText={setBankName} />
               <Field testID="teacher-iban" label={t("رقم الآيبان (IBAN)", "IBAN")} value={iban} onChangeText={setIban} placeholder="SA00 0000 0000 0000 0000 0000" />
               <Field testID="teacher-account-holder" label={t("اسم صاحب الحساب", "Account holder")} value={accountHolder} onChangeText={setAccountHolder} />
               <Text style={[styles.note, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{t("تُستخدم هذه البيانات فقط عند معالجة الإدارة لطلبات السحب.", "These details are only used when administration processes withdrawal requests.")}</Text>
              </FormCard>
            </ProfileSection>

            <ProfileSection number="٠٥" title={t("المؤهلات والشهادات", "Qualifications and certificates")} hint={t("أضف مستنداتك المهنية واحتفظ بها هنا", "Add and keep your professional documents here")} icon="file-text">
              <FormCard>
               <Field testID="certificate-name" label={t("اسم الشهادة", "Certificate name")} value={certificateName} onChangeText={setCertificateName} placeholder={t("مثال: بكالوريوس تربية", "Example: Bachelor of Education")} />
               <Pressable testID="pick-certificate" onPress={() => void pickCertificate()} style={[styles.outlineButton, { borderColor: colors.border }]}><Icon name="paperclip" size={16} color={colors.teal} /><Text style={[styles.outlineText, { color: colors.foreground }]}>{certificateFile?.name ?? t("اختيار ملف الشهادة", "Choose certificate file")}</Text></Pressable>
               <Pressable testID="upload-certificate" disabled={uploading} onPress={() => void uploadCertificate()} style={[styles.action, { backgroundColor: uploading ? colors.muted : colors.teal }]}>{uploading ? <ActivityIndicator color={colors.primaryForeground} /> : <Text style={[styles.actionText, { color: colors.primaryForeground }]}>{t("رفع الشهادة", "Upload certificate")}</Text>}</Pressable>
               {certificateUploadError ? <InlineRetryNotice testID="certificate-upload-error" retryTestID="retry-certificate-upload" message={certificateUploadError} retryLabel={t("إعادة المحاولة", "Retry")} direction={direction} disabled={uploading} onRetry={() => void uploadCertificate()} /> : null}
               {certificates.map((certificate) => {
                 const id = String(certificate.id);
                 const fileUrl = typeof certificate.file_url === "string" && certificate.file_url ? certificate.file_url : undefined;
                  const displayName = String(certificate.name ?? t("شهادة", "Certificate"));
                 return <View key={id}>
                    <View style={[styles.certificate, { borderColor: colors.border, flexDirection: isRTL ? "row-reverse" : "row" }]}>
                      <View style={[styles.certificateCopy, { alignItems: isRTL ? "flex-end" : "flex-start" }]}>
                        <Text style={[styles.certificateName, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{displayName}</Text>
                        <Text style={[styles.note, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{String(certificate.file_name ?? "")}</Text>
                      </View>
                      {fileUrl ? (
                        <Pressable
                          testID={`view-certificate-${id}`}
                          accessibilityRole="button"
                          accessibilityLabel={t(`عرض الشهادة ${displayName}`, `View certificate ${displayName}`)}
                          disabled={openingCertificateId !== null || restoringCertificateId !== null || deletingCertificateId !== null}
                          onPress={() => void openCertificate(id, fileUrl, String(certificate.file_name ?? fileUrl), displayName)}
                          style={[styles.certificateView, { backgroundColor: colors.tealSoft, borderColor: colors.border }]}
                        >
                          {openingCertificateId === id
                            ? <ActivityIndicator size="small" color={colors.teal} />
                            : <Icon name="eye" size={15} color={colors.teal} />}
                          <Text style={[styles.certificateViewText, { color: colors.teal, writingDirection: direction }]}>{openingCertificateId === id ? t("جارٍ الفتح…", "Opening…") : t("عرض", "View")}</Text>
                        </Pressable>
                      ) : null}
                      <Pressable
                        testID={`delete-certificate-${id}`}
                        accessibilityRole="button"
                        accessibilityLabel={t(`حذف الشهادة ${displayName}`, `Delete certificate ${displayName}`)}
                        hitSlop={8}
                        disabled={deletingCertificateId !== null || restoringCertificateId === id}
                        onPress={() => void deleteCertificate(id, fileUrl)}
                      >
                        {deletingCertificateId === id ? <ActivityIndicator color={colors.destructive} /> : <Icon name="trash-2" size={17} color={colors.destructive} />}
                      </Pressable>
                   </View>
                     {certificateOpenError?.id === id ? (
                       <InlineRetryNotice
                         testID={`certificate-open-error-${id}`}
                         retryTestID={certificateOpenError.canRestore ? `restore-certificate-${id}` : `retry-open-certificate-${id}`}
                         message={certificateOpenError.message}
                         retryLabel={certificateOpenError.canRestore ? t("اختيار الصورة الأصلية", "Choose original image") : t("إعادة المحاولة", "Retry")}
                         direction={direction}
                         disabled={openingCertificateId !== null || restoringCertificateId !== null || deletingCertificateId !== null}
                         onRetry={() => fileUrl && (certificateOpenError.canRestore
                           ? void restoreCertificate(id, fileUrl, String(certificate.file_name ?? fileUrl), displayName)
                           : void openCertificate(id, fileUrl, String(certificate.file_name ?? fileUrl), displayName))}
                       />
                     ) : null}
                   {certificateDeleteError?.id === id ? <InlineRetryNotice testID={`certificate-delete-error-${id}`} retryTestID={`retry-delete-certificate-${id}`} message={certificateDeleteError.message} retryLabel={t("إعادة المحاولة", "Retry")} direction={direction} disabled={deletingCertificateId !== null} onRetry={() => void deleteCertificate(id, fileUrl)} /> : null}
                 </View>;
               })}
              </FormCard>
            </ProfileSection>
          </> : (
            <ProfileSection number="٠٣" title={t("المرحلة الدراسية", "School stage")} hint={t("اختر مرحلتك لعرض ما يناسب رحلتك التعليمية", "Choose your stage to personalize your learning journey")} icon="book-open">
              <StagePicker testID="student-stage" value={studentStage} options={STAGES} onChange={setStudentStage} />
            </ProfileSection>
          )}

          <ProfileSection number={teacher ? "٠٦" : "٠٤"} title={t("الإعدادات والإشعارات", "Settings and notifications")} hint={t("اختر التنبيهات التي تناسبك", "Choose the notifications that work for you")} icon="calendar">
            <FormCard>
              <ToggleRow testID="notify-before-session" icon="calendar" label={t("تنبيه قبل موعد الجلسة", "Notify before a session")} value={notifyBefore} onValueChange={setNotifyBefore} />
              <ToggleRow testID="notify-after-session" icon="check-circle" label={t("تنبيه بعد انتهاء الجلسة", "Notify after a session")} value={notifyAfter} onValueChange={setNotifyAfter} />
              <ToggleRow testID="notify-subscription-expiry" icon="credit-card" label={t("تنبيه قرب انتهاء الاشتراك", "Notify when your plan is expiring")} value={notifyExpiry} onValueChange={setNotifyExpiry} />
            </FormCard>
          </ProfileSection>
          <Pressable testID="save-profile" disabled={saving || !dataLoaded} onPress={() => void save()} style={[styles.action, { backgroundColor: saving || !dataLoaded ? colors.muted : colors.primary }]}>{saving ? <ActivityIndicator color={colors.primaryForeground} /> : <><Icon name="save" size={16} color={colors.primaryForeground} /><Text style={[styles.actionText, { color: colors.primaryForeground }]}>{t("حفظ التغييرات", "Save changes")}</Text></>}</Pressable>
          <BuildStamp color={colors.mutedForeground} />
          {profileSaveError ? <InlineRetryNotice testID="profile-save-error" retryTestID="retry-profile-save" message={profileSaveError} retryLabel={t("إعادة محاولة الحفظ", "Retry save")} direction={direction} disabled={saving} onRetry={() => void save()} /> : null}
          {profileRefreshError ? <InlineRetryNotice testID="profile-refresh-error" retryTestID="retry-profile-refresh" message={profileRefreshError} retryLabel={t("إعادة تحديث الحساب", "Retry refresh")} direction={direction} disabled={refreshingProfile} onRetry={() => void retryProfileRefresh()} /> : null}

          <ProfileSection kicker={t("نحن هنا لمساعدتك", "We are here to help")} title={t("المساعدة والدعم", "Help and support")} hint={t("روابط مهمة لإدارة تجربتك على أجيال المعرفة", "Important links for your Ajyal experience")} icon="help-circle">
            <FormCard>
              <LinkRow icon="help-circle" label={t("مركز المساعدة", "Help center")} onPress={() => router.push("/help-center")} />
             <LinkRow icon="message-circle" label={t("تواصل مع الفريق", "Contact the team")} onPress={() => router.push("/support")} />
             <LinkRow icon="shield" label={t("سياسة الخصوصية", "Privacy policy")} onPress={() => router.push("/privacy")} />
             <LinkRow icon="file-text" label={t("شروط الاستخدام", "Terms of use")} onPress={() => router.push("/terms")} />
             <LinkRow icon="trash-2" label={t("حذف حسابي", "Delete my account")} onPress={() => router.push("/delete-account")} />
            </FormCard>
          </ProfileSection>
          <View
            testID="profile-sign-out-section"
            style={[styles.profileSection, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: colors.radius + 8, shadowColor: colors.primary }]}
          >
            <View style={[styles.profileSectionGlow, { backgroundColor: colors.muted, pointerEvents: "none" }]} />
            <View style={[styles.profileSectionAccent, isRTL ? { right: 0 } : { left: 0 }, { backgroundColor: colors.destructive, pointerEvents: "none" }]} />
            <View style={styles.profileSectionBody}>
              <FormCard>
                <LinkRow testID="profile-sign-out" icon="log-out" label={loggingOut ? t("جارٍ تسجيل الخروج...", "Signing out...") : t("تسجيل الخروج", "Sign out")} destructive onPress={openLogoutConfirmation} />
              </FormCard>
            </View>
          </View>
        </>
      )}
    </Screen>
    {showLogoutConfirmation ? (
      <Modal
        testID="logout-confirmation"
        transparent
        animationType="fade"
        onRequestClose={cancelLogout}
      >
        <View style={styles.logoutOverlay}>
          <View style={[styles.logoutDialog, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={[styles.logoutDialogIcon, { backgroundColor: `${colors.destructive}18` }]}>
              <Icon name="log-out" size={20} color={colors.destructive} />
            </View>
            <Text accessibilityRole="header" style={[styles.logoutDialogTitle, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>
              {t("تسجيل الخروج", "Sign out")}
            </Text>
            <Text style={[styles.logoutDialogBody, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>
              {t("هل تريد تسجيل الخروج من حسابك؟", "Do you want to sign out of your account?")}
            </Text>
            {logoutError ? (
              <Text accessibilityRole="alert" style={[styles.logoutDialogError, { color: colors.destructive, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>
                {logoutError}
              </Text>
            ) : null}
            <View style={[styles.logoutDialogActions, { flexDirection: isRTL ? "row-reverse" : "row" }]}>
              <Pressable
                testID="cancel-profile-sign-out"
                accessibilityRole="button"
                disabled={loggingOut}
                onPress={cancelLogout}
                style={[styles.logoutDialogButton, { backgroundColor: colors.muted, opacity: loggingOut ? 0.6 : 1 }]}
              >
                <Text style={[styles.logoutDialogButtonText, { color: colors.foreground }]}>{t("إلغاء", "Cancel")}</Text>
              </Pressable>
              <Pressable
                testID="confirm-profile-sign-out"
                accessibilityRole="button"
                disabled={loggingOut}
                onPress={() => void confirmLogout()}
                style={[styles.logoutDialogButton, { backgroundColor: colors.destructive, opacity: loggingOut ? 0.7 : 1 }]}
              >
                {loggingOut ? <ActivityIndicator size="small" color={colors.primaryForeground} /> : <Text style={[styles.logoutDialogButtonText, { color: colors.primaryForeground }]}>{t("تسجيل الخروج", "Sign out")}</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    ) : null}
    <Modal
      visible={certificateViewer !== null}
      animationType="fade"
      presentationStyle="fullScreen"
      onRequestClose={() => { certificateRequest.current += 1; setCertificateViewer(null); }}
      testID="certificate-viewer"
    >
      <View
        testID="certificate-viewer-content"
        style={[
          styles.viewerRoot,
          {
            backgroundColor: colors.background,
            paddingTop: Math.max(insets.top, 12) + 8,
            paddingBottom: Math.max(insets.bottom, 12),
          },
        ]}
      >
        <View style={[styles.viewerHeader, { borderBottomColor: colors.border, flexDirection: isRTL ? "row" : "row-reverse" }]}>
          <Pressable
            testID="close-certificate-viewer"
            accessibilityRole="button"
            accessibilityLabel={t("إغلاق عارض الشهادة", "Close certificate viewer")}
            onPress={() => { certificateRequest.current += 1; setCertificateViewer(null); }}
            hitSlop={8}
            style={styles.viewerClose}
          >
            <Icon name="x" size={21} color={colors.foreground} />
          </Pressable>
          <View style={[styles.viewerHeading, { alignItems: isRTL ? "flex-end" : "flex-start" }]}>
            <Text numberOfLines={1} style={[styles.viewerTitle, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>
              {certificateViewer?.name}
            </Text>
            <Text numberOfLines={1} style={[styles.viewerFileName, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>
              {certificateViewer?.fileName}
            </Text>
          </View>
        </View>
        {certificateViewer?.kind === "image" && certificateViewer.url ? (
          <Image
            testID="certificate-image-preview"
            accessibilityLabel={certificateViewer.name}
            source={{ uri: certificateViewer.url }}
            resizeMode="contain"
            style={styles.viewerImage}
          />
        ) : certificateViewer?.kind === "pdf" && certificateViewer.url ? (
          <View testID="certificate-pdf-preview" style={styles.viewerPdfContainer}>
            <CertificatePdfDocument
              uri={certificateViewer.url}
              retryKey={certificatePdfAttempt}
              onLoadComplete={() => {
                setCertificatePdfLoading(false);
                setCertificatePdfError(false);
              }}
              onError={() => {
                setCertificatePdfLoading(false);
                setCertificatePdfError(true);
              }}
            />
            {certificatePdfLoading ? (
              <View pointerEvents="none" style={styles.viewerPdfLoading}>
                <ActivityIndicator size="large" color={colors.primary} />
                <Text style={[styles.viewerNoticeBody, { color: colors.mutedForeground, writingDirection: direction }]}>
                  {t("جارٍ تحميل الشهادة...", "Loading certificate...")}
                </Text>
              </View>
            ) : null}
            {certificatePdfError ? (
              <View style={[styles.viewerPdfError, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <Text style={[styles.viewerNoticeBody, { color: colors.destructive, writingDirection: direction }]}>
                  {t("تعذر تحميل ملف PDF. تحقق من الاتصال ثم أعد المحاولة.", "Could not load the PDF. Check your connection and try again.")}
                </Text>
                <Pressable
                  testID="retry-certificate-pdf"
                  accessibilityRole="button"
                  onPress={() => {
                    if (!certificateViewer) return;
                    const certificate = certificates.find((item) => item.id === certificateViewer.id);
                    setCertificateViewer(null);
                    if (certificate && typeof certificate.file_url === "string") {
                      void openCertificate(certificateViewer.id, certificate.file_url, certificateViewer.fileName, certificateViewer.name);
                    }
                  }}
                  style={[styles.viewerPdfRetry, { backgroundColor: colors.primary }]}
                >
                  <Text style={[styles.viewerPdfRetryText, { color: colors.primaryForeground }]}>
                    {t("إعادة المحاولة", "Retry")}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : (
          <View
            testID="certificate-viewer-unsupported-notice"
            style={styles.viewerNotice}
          >
            <View style={[styles.viewerNoticeIcon, { backgroundColor: colors.navySoft }]}>
              <Icon name="alert-circle" size={30} color={colors.primary} />
            </View>
            <Text style={[styles.viewerNoticeTitle, { color: colors.foreground, writingDirection: direction }]}>
              {t("المعاينة غير متاحة لهذا الملف", "Preview is unavailable for this file")}
            </Text>
            <Text style={[styles.viewerNoticeBody, { color: colors.mutedForeground, writingDirection: direction }]}>
              {t("لا نفتح الشهادة في متصفح أو تطبيق خارجي.", "Certificates are not opened in an external browser or app.")}
            </Text>
          </View>
        )}
      </View>
    </Modal>
    <Modal testID="phone-change-verify" visible={phoneVerify !== null} transparent animationType="fade" onRequestClose={cancelPhoneVerify}>
      <View style={styles.logoutOverlay}>
        <View style={[styles.logoutDialog, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <PhoneChangeCodePrompt
            phoneLocal={phoneVerify ?? ""}
            saving={phoneVerifying}
            error={phoneVerifyError}
            onConfirm={(code) => void confirmNewPhone(code)}
            onCancel={cancelPhoneVerify}
          />
        </View>
      </View>
    </Modal>
    </>
  );
}

type ProfileSectionIcon = "user" | "book-open" | "credit-card" | "file-text" | "calendar" | "help-circle" | "log-out";

function ProfileSection({ number, kicker, title, hint, icon, children, defaultExpanded = false }: { number?: string; kicker?: string; title: string; hint: string; icon: ProfileSectionIcon; children: React.ReactNode; defaultExpanded?: boolean }) {
  const colors = useColors();
  const { t, direction } = useAppPreferences();
  const isRTL = direction === "rtl";
  const [expanded, setExpanded] = useState(defaultExpanded);
  return (
    <View style={[styles.profileSection, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: colors.radius + 8, shadowColor: colors.primary }]}>
      <View style={[styles.profileSectionGlow, { backgroundColor: colors.muted, pointerEvents: "none" }]} />
      <View style={[styles.profileSectionAccent, isRTL ? { right: 0 } : { left: 0 }, { backgroundColor: icon === "credit-card" ? colors.accentForeground : icon === "file-text" ? colors.teal : colors.primary, pointerEvents: "none" }]} />
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${title}, ${expanded ? t("إخفاء القسم", "Collapse section") : t("فتح القسم", "Expand section")}`}
        onPress={() => setExpanded((current) => !current)}
        style={({ pressed }) => [styles.profileSectionHeader, { flexDirection: isRTL ? "row-reverse" : "row", borderBottomColor: colors.border, borderBottomWidth: expanded ? 1 : 0, opacity: pressed ? 0.82 : 1 }]}
      >
        <View style={[styles.profileSectionIcon, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Icon name={icon} size={18} color={colors.teal} />
        </View>
        <View style={[styles.profileSectionCopy, { alignItems: isRTL ? "flex-end" : "flex-start" }]}>
          <Text style={[styles.profileSectionKicker, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>
            {number ? t(`القسم ${number}`, `Section ${number}`) : kicker}
          </Text>
          <Text accessibilityRole="header" style={[styles.profileSectionTitle, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{title}</Text>
          <Text style={[styles.profileSectionHint, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{hint}</Text>
        </View>
        <View style={[styles.profileSectionArrow, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Icon name={expanded ? "chevron-up" : "chevron-down"} size={15} color={colors.teal} />
        </View>
      </Pressable>
      {expanded ? <View style={styles.profileSectionBody}>{children}</View> : null}
    </View>
  );
}

function FormCard({ children }: { children: React.ReactNode }) {
  return <View>{children}</View>;
}

function StagePicker({ testID, value, options, onChange }: { testID: string; value: string; options: string[]; onChange: (value: string) => void }) {
  const colors = useColors();
  const { t, direction } = useAppPreferences();
  const isRTL = direction === "rtl";
  const selectedLabel = value ? t(value, STAGE_TRANSLATIONS[value] ?? value) : t("لم تحدد المرحلة بعد", "No stage selected yet");

  return (
    <View>
      <View style={[styles.stageLabelRow, { flexDirection: isRTL ? "row-reverse" : "row" }]}>
        <Text style={[styles.stageLabel, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{t("المرحلة الحالية", "Current stage")}</Text>
        <Text style={[styles.stageHint, { color: colors.mutedForeground, writingDirection: direction }]}>{t("اختيار واحد", "Choose one")}</Text>
      </View>
      <View style={[styles.stageGrid, { flexDirection: isRTL ? "row-reverse" : "row" }]}>
        {options.map((option) => {
          const selected = value === option;
          return (
            <Pressable
              key={option}
              testID={`${testID}-${option}`}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={t(option, STAGE_TRANSLATIONS[option] ?? option)}
              onPress={() => onChange(selected ? "" : option)}
              style={[styles.stageOption, { backgroundColor: selected ? colors.tealSoft : colors.background, borderColor: selected ? colors.teal : colors.border }]}
            >
              <Text style={[styles.stageOptionText, { color: selected ? colors.teal : colors.foreground, writingDirection: direction }]}>{t(option, STAGE_TRANSLATIONS[option] ?? option)}</Text>
              {selected ? <Icon name="check" size={14} color={colors.teal} /> : null}
            </Pressable>
          );
        })}
      </View>
      <View style={[styles.stageNote, { backgroundColor: colors.muted, flexDirection: isRTL ? "row-reverse" : "row" }]}>
        <Icon name="book-open" size={15} color={colors.teal} />
        <Text testID={`${testID}-selected-label`} style={[styles.stageNoteText, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? "right" : "left" }]}>{t("اختيارك الحالي", "Current selection")}: {selectedLabel}</Text>
      </View>
    </View>
  );
}

function Field({ label, multiline, ...props }: React.ComponentProps<typeof TextInput> & { label: string; multiline?: boolean }) {
  const colors = useColors();
  const { direction } = useAppPreferences();
  return <View style={styles.field}><Text style={[styles.label, { color: colors.foreground, writingDirection: direction, textAlign: direction === "rtl" ? "right" : "left" }]}>{label}</Text><TextInput {...props} multiline={multiline} textAlign={direction === "rtl" ? "right" : "left"} placeholderTextColor={colors.mutedForeground} style={[styles.input, multiline && styles.multiline, !props.editable && props.editable === false && { backgroundColor: colors.muted }, { color: colors.foreground, borderColor: colors.border, writingDirection: direction }]} /></View>;
}

function ChoiceGroup({ testID, label, options, selected, onToggle, single }: { testID: string; label: string; options: string[]; selected: string[]; onToggle: (value: string) => void; single?: boolean }) {
  const colors = useColors();
  const { t, direction } = useAppPreferences();
  return <View style={styles.field}><Text style={[styles.label, { color: colors.foreground, writingDirection: direction, textAlign: direction === "rtl" ? "right" : "left" }]}>{label}</Text><View style={[styles.chips, { justifyContent: direction === "rtl" ? "flex-end" : "flex-start" }]}>{options.map((option) => { const active = selected.includes(option); return <Pressable key={option} testID={`${testID}-${option}`} accessibilityRole={single ? "radio" : "checkbox"} accessibilityState={{ checked: active }} onPress={() => onToggle(option)} style={[styles.chip, { backgroundColor: active ? colors.tealSoft : colors.background, borderColor: active ? colors.teal : colors.border }]}><Text style={[styles.chipText, { color: active ? colors.teal : colors.foreground, writingDirection: direction }]}>{t(option, STAGE_TRANSLATIONS[option] ?? option)}</Text></Pressable>; })}</View></View>;
}

function ToggleRow({ testID, icon, label, value, onValueChange }: { testID?: string; icon: "calendar" | "check-circle" | "credit-card"; label: string; value: boolean; onValueChange: (value: boolean) => void }) {
  const colors = useColors();
  const { direction } = useAppPreferences();
  const iconColor = icon === "credit-card" ? colors.accentForeground : icon === "check-circle" ? colors.primary : colors.teal;
  const iconBackground = icon === "credit-card" ? colors.goldSoft : icon === "check-circle" ? colors.navySoft : colors.tealSoft;
  return <View style={[styles.toggle, { borderBottomColor: colors.border, flexDirection: direction === "rtl" ? "row" : "row-reverse" }]}><Switch testID={testID} value={value} onValueChange={onValueChange} trackColor={{ false: colors.muted, true: colors.teal }} thumbColor={colors.card} /><Text style={[styles.toggleText, { color: colors.foreground, textAlign: direction === "rtl" ? "right" : "left", writingDirection: direction }]}>{label}</Text><View style={[styles.toggleIcon, { backgroundColor: iconBackground }]}><Icon name={icon} size={16} color={iconColor} /></View></View>;
}

function LinkRow({ icon, label, onPress, destructive = false, testID }: { icon: "help-circle" | "message-circle" | "shield" | "file-text" | "log-out" | "trash-2"; label: string; onPress: () => void; destructive?: boolean; testID?: string }) {
  const colors = useColors();
  const { direction } = useAppPreferences();
  const iconColor = destructive ? colors.destructive : icon === "help-circle" ? colors.primary : icon === "message-circle" ? colors.teal : colors.accentForeground;
  const iconBackground = destructive ? `${colors.destructive}18` : icon === "help-circle" ? colors.navySoft : icon === "message-circle" ? colors.tealSoft : colors.goldSoft;
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[styles.linkRow, { borderBottomColor: colors.border, flexDirection: direction === "rtl" ? "row" : "row-reverse" }]}><Icon name={direction === "rtl" ? "arrow-left" : "arrow-right"} size={15} color={colors.mutedForeground} /><Text style={[styles.linkText, { color: destructive ? colors.destructive : colors.foreground, textAlign: direction === "rtl" ? "right" : "left", writingDirection: direction }]}>{label}</Text><View style={[styles.linkIcon, { backgroundColor: iconBackground }]}><Icon name={icon} size={17} color={iconColor} /></View></Pressable>;
}

const styles = StyleSheet.create({
  hero: { minHeight: 142, borderWidth: 1, borderRadius: 24, padding: 17, alignItems: "center", marginBottom: 16, overflow: "hidden", position: "relative", shadowOpacity: 0.12, shadowRadius: 16, shadowOffset: { width: 0, height: 7 }, elevation: 4 },
  heroGlow: { position: "absolute", width: 180, height: 180, borderRadius: 90, top: -116, left: -46, opacity: 0.72 },
  heroGlowSecondary: { position: "absolute", width: 112, height: 112, borderRadius: 56, bottom: -78, right: -30, opacity: 0.7 },
  heroAccent: { position: "absolute", height: 4, width: 64, borderRadius: 2, top: 0, left: 22, opacity: 0.9 },
  avatar: { width: 62, height: 62, borderRadius: 20, alignItems: "center", justifyContent: "center", shadowColor: "#173E8C", shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  heroCopy: { flex: 1, marginHorizontal: 13 },
  heroEyebrow: { fontSize: 9, fontFamily: "Inter_600SemiBold", writingDirection: "rtl", marginBottom: 4, opacity: 0.82 },
  heroName: { maxWidth: "100%", fontSize: 20, lineHeight: 26, fontFamily: "Inter_700Bold", writingDirection: "rtl" },
  heroMetaRow: { width: "100%", alignItems: "center", gap: 7, marginTop: 7 },
  rolePill: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  rolePillText: { fontSize: 9, fontFamily: "Inter_700Bold" },
  heroMeta: { flex: 1, fontSize: 10, lineHeight: 14, fontFamily: "Inter_500Medium", writingDirection: "rtl" },
  heroStatus: { alignSelf: "flex-end", flexDirection: "row", alignItems: "center", gap: 5, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 5, marginTop: 7 },
  heroStatusText: { fontSize: 9, fontFamily: "Inter_700Bold" },
  intro: { alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 8, marginBottom: 14 },
  introCopy: { flex: 1, minWidth: 0 },
  introTitle: { fontSize: 17, lineHeight: 23, fontFamily: "Inter_700Bold" },
  introDescription: { fontSize: 10, lineHeight: 16, fontFamily: "Inter_400Regular", marginTop: 3 },
  introTag: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 7 },
  introTagText: { fontSize: 9, fontFamily: "Inter_600SemiBold" },
  center: { minHeight: 180, alignItems: "center", justifyContent: "center" },
  profileSection: { borderWidth: 1, overflow: "hidden", marginBottom: 15, position: "relative", shadowOpacity: 0.1, shadowRadius: 15, shadowOffset: { width: 0, height: 6 }, elevation: 3 },
  profileSectionGlow: { position: "absolute", width: 132, height: 132, borderRadius: 66, top: -70, left: -46, opacity: 0.42 },
  profileSectionAccent: { position: "absolute", top: 13, bottom: 13, width: 4, borderRadius: 2, opacity: 0.82 },
  profileSectionHeader: { minHeight: 82, alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1 },
  profileSectionIcon: { width: 43, height: 43, borderRadius: 14, alignItems: "center", justifyContent: "center", borderWidth: 1, shadowColor: "#173E8C", shadowOpacity: 0.12, shadowRadius: 7, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  profileSectionArrow: { width: 30, height: 30, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  profileSectionCopy: { flex: 1, minWidth: 0 },
  profileSectionKicker: { fontSize: 9, fontFamily: "Inter_500Medium", marginBottom: 2 },
  profileSectionTitle: { fontSize: 13, lineHeight: 19, fontFamily: "Inter_700Bold" },
  profileSectionHint: { fontSize: 10, lineHeight: 15, fontFamily: "Inter_400Regular", marginTop: 3 },
  profileSectionBody: { paddingHorizontal: 14, paddingTop: 15, paddingBottom: 1 },
  stageLabelRow: { alignItems: "center", justifyContent: "space-between", marginBottom: 9 },
  stageLabel: { fontSize: 10, fontFamily: "Inter_700Bold" },
  stageHint: { fontSize: 9, fontFamily: "Inter_400Regular" },
  stageGrid: { flexWrap: "wrap", gap: 8 },
  stageOption: { flexGrow: 1, flexBasis: "46%", minWidth: 120, minHeight: 42, borderWidth: 1, borderRadius: 12, paddingHorizontal: 8, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5 },
  stageOptionText: { fontSize: 10, fontFamily: "Inter_600SemiBold", textAlign: "center" },
  stageNote: { minHeight: 38, alignItems: "center", gap: 7, borderRadius: 11, paddingHorizontal: 10, marginTop: 10 },
  stageNoteText: { flex: 1, fontSize: 9, lineHeight: 15, fontFamily: "Inter_400Regular" },
  field: { marginBottom: 13 },
  label: { fontSize: 11, fontFamily: "Inter_700Bold", textAlign: "right", writingDirection: "rtl", marginBottom: 7 },
  input: { minHeight: 45, borderWidth: 1, borderRadius: 12, paddingHorizontal: 11, fontSize: 12, fontFamily: "Inter_400Regular", writingDirection: "rtl" },
  multiline: { minHeight: 95, paddingTop: 11, textAlignVertical: "top" },
  pair: { flexDirection: "row", gap: 10 },
  half: { flex: 1 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 7, justifyContent: "flex-end" },
  chip: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  chipText: { fontSize: 10, fontFamily: "Inter_600SemiBold", writingDirection: "rtl" },
  note: { fontSize: 9, lineHeight: 16, fontFamily: "Inter_400Regular", textAlign: "right", writingDirection: "rtl" },
  outlineButton: { minHeight: 43, borderWidth: 1, borderRadius: 12, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, paddingHorizontal: 10 },
  outlineText: { fontSize: 11, fontFamily: "Inter_600SemiBold", maxWidth: "85%" },
  action: { minHeight: 48, borderRadius: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, marginBottom: 18 },
  actionText: { fontSize: 12, fontFamily: "Inter_700Bold", writingDirection: "rtl" },
  errorNotice: { minHeight: 52, borderWidth: 1, borderRadius: 12, alignItems: "center", gap: 9, padding: 10, marginTop: 9, marginBottom: 12 },
  errorMessage: { flex: 1, fontSize: 10, lineHeight: 16, fontFamily: "Inter_500Medium" },
  errorRetry: { minHeight: 34, borderRadius: 9, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  errorRetryText: { fontSize: 9, fontFamily: "Inter_700Bold" },
  certificate: { minHeight: 59, borderTopWidth: 1, alignItems: "center", gap: 10, marginTop: 12, paddingTop: 12 },
  certificateCopy: { flex: 1, minWidth: 0, alignItems: "flex-end" },
  certificateName: { fontSize: 11, fontFamily: "Inter_700Bold", writingDirection: "rtl" },
  certificateView: { minHeight: 38, borderWidth: 1, borderRadius: 11, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  certificateViewText: { fontSize: 10, fontFamily: "Inter_700Bold" },
  viewerRoot: { flex: 1, paddingHorizontal: 14 },
  viewerHeader: { minHeight: 58, borderBottomWidth: 1, flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 10 },
  viewerClose: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
  viewerHeading: { flex: 1, minWidth: 0 },
  viewerTitle: { width: "100%", fontSize: 15, fontFamily: "Inter_700Bold" },
  viewerFileName: { width: "100%", fontSize: 10, fontFamily: "Inter_400Regular", marginTop: 3 },
  viewerImage: { flex: 1, width: "100%", marginVertical: 12 },
  viewerPdfContainer: { flex: 1, width: "100%", marginVertical: 12, position: "relative" },
  viewerPdfLoading: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: "rgba(255,255,255,0.82)" },
  viewerPdfError: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", borderWidth: 1, borderRadius: 14, padding: 20 },
  viewerPdfRetry: { minHeight: 40, borderRadius: 11, paddingHorizontal: 18, alignItems: "center", justifyContent: "center", marginTop: 14 },
  viewerPdfRetryText: { fontSize: 12, fontFamily: "Inter_700Bold" },
  viewerNotice: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 22 },
  viewerNoticeIcon: { width: 62, height: 62, borderRadius: 20, alignItems: "center", justifyContent: "center", marginBottom: 16 },
  viewerNoticeTitle: { fontSize: 18, fontFamily: "Inter_700Bold", textAlign: "center" },
  viewerNoticeBody: { maxWidth: 320, fontSize: 13, lineHeight: 20, fontFamily: "Inter_400Regular", textAlign: "center", marginTop: 8 },
  toggle: { minHeight: 57, borderBottomWidth: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  toggleText: { flex: 1, textAlign: "right", fontSize: 11, fontFamily: "Inter_600SemiBold", writingDirection: "rtl" },
  toggleIcon: { width: 35, height: 35, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  linkRow: { minHeight: 57, borderBottomWidth: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  linkText: { flex: 1, textAlign: "right", fontSize: 11, fontFamily: "Inter_600SemiBold", writingDirection: "rtl" },
  linkIcon: { width: 35, height: 35, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  logoutOverlay: { flex: 1, alignItems: "center", justifyContent: "center", padding: 22, backgroundColor: "rgba(8, 18, 38, 0.48)" },
  logoutDialog: { width: "100%", maxWidth: 360, borderWidth: 1, borderRadius: 22, padding: 20, shadowColor: "#10264A", shadowOpacity: 0.2, shadowRadius: 20, shadowOffset: { width: 0, height: 9 }, elevation: 8 },
  logoutDialogIcon: { width: 42, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center", marginBottom: 12 },
  logoutDialogTitle: { fontSize: 16, lineHeight: 22, fontFamily: "Inter_700Bold" },
  logoutDialogBody: { fontSize: 12, lineHeight: 18, fontFamily: "Inter_400Regular", marginTop: 5 },
  logoutDialogError: { fontSize: 11, lineHeight: 16, fontFamily: "Inter_500Medium", marginTop: 10 },
  logoutDialogActions: { gap: 9, marginTop: 18 },
  logoutDialogButton: { flex: 1, minHeight: 44, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  logoutDialogButtonText: { fontSize: 12, fontFamily: "Inter_700Bold" },
});