import { privateStoragePath, PRIVATE_FILE_TTL_SECONDS } from "./privateFiles.ts";

export type ProfileRole = "student" | "teacher";

export type ProfileFormValues = {
  fullName: string;
  phone: string;
  studentStage: string;
  notifyBefore: boolean;
  notifyAfter: boolean;
  notifyExpiry: boolean;
  bio: string;
  yearsExperience: string;
  nationality: string;
  availableFrom: string;
  availableTo: string;
  availableDays: string[];
  bankName: string;
  iban: string;
  accountHolder: string;
  teachingStages: string[];
  gender: "male" | "female" | "";
  selectedSubject: string | null;
};

export type ProfileSubject = { id: string; name: string };
export type ProfileCertificate = Record<string, unknown>;

export type ProfileData = ProfileFormValues & {
  teacherProfileId: string | null;
  subjects: ProfileSubject[];
  certificates: ProfileCertificate[];
};

type QueryResult<T = unknown> = {
  data: T | null;
  error: { message?: string } | null;
};

type QueryBuilder = PromiseLike<QueryResult> & {
  select: (columns?: string) => QueryBuilder;
  update: (values: Record<string, unknown>) => QueryBuilder;
  delete: () => QueryBuilder;
  insert: (values: Record<string, unknown>) => QueryBuilder;
  eq: (column: string, value: unknown) => QueryBuilder;
  order: (column: string, options?: { ascending?: boolean }) => QueryBuilder;
  single: () => Promise<QueryResult>;
};

export type ProfileDataClient = {
  from: (table: string) => QueryBuilder;
  storage: {
    from: (bucket: string) => {
      upload: (
        path: string,
        body: ArrayBuffer,
        options?: { contentType?: string; upsert?: boolean },
      ) => Promise<QueryResult>;
      remove: (paths: string[]) => Promise<QueryResult>;
      createSignedUrl: (
        path: string,
        expiresIn: number,
      ) => Promise<QueryResult<{ signedUrl?: string }>>;
    };
  };
};

const MAX_CERTIFICATE_BYTES = 10 * 1024 * 1024;
const CERTIFICATE_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

function throwIfError(result: QueryResult, fallback: string): void {
  if (result.error) {
    throw new Error(result.error.message || fallback);
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function text(row: Record<string, unknown>, key: string): string {
  return typeof row[key] === "string" ? row[key] as string : "";
}

function rows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    : [];
}

export async function loadProfileData(
  client: ProfileDataClient,
  userId: string,
  role: ProfileRole,
): Promise<ProfileData> {
  return withTransientNetworkRetry(() => loadProfileDataOnce(client, userId, role));
}

async function loadProfileDataOnce(
  client: ProfileDataClient,
  userId: string,
  role: ProfileRole,
): Promise<ProfileData> {
  const baseQuery = client
    .from("profiles")
    .select("full_name,phone,teaching_stage,gender,notify_before_session,notify_after_session,notify_subscription_expiry")
    .eq("user_id", userId)
    .single();
  if (role !== "student") {
    // Teacher path: everything loads in a single parallel round. The
    // teacher_subjects lookup joins teacher_profiles so it does not need to
    // wait for the teacher profile id.
    const [baseResult, teacherResult, subjectResult, certificateResult, relationResult] = await Promise.all([
      baseQuery,
      client.from("teacher_profiles").select("*").eq("user_id", userId).single(),
      client.from("subjects").select("id,name").order("name"),
      client.from("teacher_certificates").select("*").eq("teacher_id", userId).order("created_at", { ascending: false }),
      client.from("teacher_subjects").select("subject_id, teacher_profiles!inner(user_id)").eq("teacher_profiles.user_id", userId),
    ]);
    return buildTeacherProfileData(baseResult, teacherResult, subjectResult, certificateResult, relationResult);
  }
  const baseResult = await baseQuery;
  throwIfError(baseResult, "Could not load the account profile.");
  const base = record(baseResult.data);

  const data: ProfileData = {
    fullName: text(base, "full_name"),
    phone: text(base, "phone"),
    studentStage: text(base, "teaching_stage"),
    notifyBefore: typeof base.notify_before_session === "boolean" ? base.notify_before_session : true,
    notifyAfter: typeof base.notify_after_session === "boolean" ? base.notify_after_session : true,
    notifyExpiry: typeof base.notify_subscription_expiry === "boolean" ? base.notify_subscription_expiry : true,
    teacherProfileId: null,
    bio: "",
    yearsExperience: "",
    nationality: "",
    availableFrom: "",
    availableTo: "",
    availableDays: [],
    bankName: "",
    iban: "",
    accountHolder: "",
    teachingStages: [],
    gender: "",
    selectedSubject: null,
    subjects: [],
    certificates: [],
  };

  return data;
}

function buildTeacherProfileData(
  baseResult: QueryResult,
  teacherResult: QueryResult,
  subjectResult: QueryResult,
  certificateResult: QueryResult,
  relationResult: QueryResult,
): ProfileData {
  throwIfError(baseResult, "Could not load the account profile.");
  throwIfError(teacherResult, "Could not load teacher details.");
  throwIfError(subjectResult, "Could not load teaching subjects.");
  throwIfError(certificateResult, "Could not load teacher certificates.");
  throwIfError(relationResult, "Could not load the teacher's selected subject.");
  const base = record(baseResult.data);

  const data: ProfileData = {
    fullName: text(base, "full_name"),
    phone: text(base, "phone"),
    studentStage: text(base, "teaching_stage"),
    notifyBefore: typeof base.notify_before_session === "boolean" ? base.notify_before_session : true,
    notifyAfter: typeof base.notify_after_session === "boolean" ? base.notify_after_session : true,
    notifyExpiry: typeof base.notify_subscription_expiry === "boolean" ? base.notify_subscription_expiry : true,
    teacherProfileId: null,
    bio: "",
    yearsExperience: "",
    nationality: "",
    availableFrom: "",
    availableTo: "",
    availableDays: [],
    bankName: "",
    iban: "",
    accountHolder: "",
    teachingStages: [],
    gender: "",
    selectedSubject: null,
    subjects: [],
    certificates: [],
  };

  const teacher = record(teacherResult.data);
  const teacherProfileId = text(teacher, "id");
  if (!teacherProfileId) {
    throw new Error("Teacher profile not found.");
  }

  data.teacherProfileId = teacherProfileId;
  data.bio = text(teacher, "bio");
  data.yearsExperience = teacher.years_experience == null ? "" : String(teacher.years_experience);
  data.nationality = text(teacher, "nationality");
  data.availableFrom = text(teacher, "available_from");
  data.availableTo = text(teacher, "available_to");
  data.availableDays = Array.isArray(teacher.available_days)
    ? teacher.available_days.filter((day): day is string => typeof day === "string")
    : [];
  data.bankName = text(teacher, "bank_name");
  data.iban = text(teacher, "iban");
  data.accountHolder = text(teacher, "account_holder_name");
  data.teachingStages = Array.isArray(teacher.teaching_stages)
    ? teacher.teaching_stages.filter((item): item is string => typeof item === "string")
    : [];
  data.gender = base.gender === "male" || base.gender === "female" ? base.gender : "";
  data.subjects = rows(subjectResult.data).flatMap((subject) => (
    typeof subject.id === "string" && typeof subject.name === "string"
      ? [{ id: subject.id, name: subject.name }]
      : []
  ));
  data.certificates = rows(certificateResult.data);

  const relation = rows(relationResult.data)[0];
  data.selectedSubject = typeof relation?.subject_id === "string" ? relation.subject_id : null;

  return data;
}

export async function saveProfileData(
  client: ProfileDataClient,
  userId: string,
  role: ProfileRole,
  teacherProfileId: string | null,
  values: ProfileFormValues,
): Promise<void> {
  if (!values.fullName.trim()) throw new Error("Name is required.");
  if (role === "teacher" && !teacherProfileId) throw new Error("Teacher profile not found.");

  const baseResult = await client.from("profiles").update({
    full_name: values.fullName.trim(),
    phone: values.phone.trim(),
    notify_before_session: values.notifyBefore,
    notify_after_session: values.notifyAfter,
    notify_subscription_expiry: values.notifyExpiry,
    ...(role === "student" ? { teaching_stage: values.studentStage || null } : {}),
    ...(role === "teacher" ? { gender: values.gender || null } : {}),
  }).eq("user_id", userId);
  throwIfError(baseResult, "Could not save the account profile.");

  if (role !== "teacher") return;

  const teacherResult = await client.from("teacher_profiles").update({
    bio: values.bio,
    years_experience: Number(values.yearsExperience) || 0,
    nationality: values.nationality || null,
    available_from: values.availableFrom || null,
    available_to: values.availableTo || null,
    available_days: values.availableDays,
    bank_name: values.bankName || null,
    iban: values.iban || null,
    account_holder_name: values.accountHolder || null,
    teaching_stages: values.teachingStages,
  }).eq("id", teacherProfileId).select("id");
  throwIfError(teacherResult, "Could not save teacher details.");

  const deleteResult = await client
    .from("teacher_subjects")
    .delete()
    .eq("teacher_id", teacherProfileId);
  throwIfError(deleteResult, "Could not update the teacher's selected subject.");

  if (values.selectedSubject) {
    const insertResult = await client.from("teacher_subjects").insert({
      teacher_id: teacherProfileId,
      subject_id: values.selectedSubject,
    });
    throwIfError(insertResult, "Could not save the teacher's selected subject.");
  }
}

export async function uploadTeacherCertificate(
  client: ProfileDataClient,
  userId: string,
  name: string,
  fileName: string,
  mimeType: string | null | undefined,
  bytes: ArrayBuffer,
  timestamp = Date.now(),
): Promise<ProfileCertificate[]> {
  const normalizedName = name.trim();
  if (!normalizedName || !fileName) throw new Error("Certificate details are incomplete.");
  if (bytes.byteLength > MAX_CERTIFICATE_BYTES) {
    throw new Error("The certificate file must be 10 MB or smaller.");
  }
  if (mimeType && !CERTIFICATE_MIME_TYPES.has(mimeType)) {
    throw new Error("Only PDF, JPG, PNG, and WebP files are supported.");
  }

  const extension = fileName.includes(".") ? fileName.split(".").pop() : "bin";
  const path = `certificates/${userId}/${timestamp}.${extension || "bin"}`;
  const storage = client.storage.from("support-files");
  const existingResult = await client
    .from("teacher_certificates")
    .select("id")
    .eq("file_url", path);
  throwIfError(existingResult, "Could not check the certificate upload status.");
  const existingCertificate = rows(existingResult.data)[0];

  const uploadOptions = { contentType: mimeType ?? undefined };
  const uploadWithRetry = (upsert: boolean) => withTransientNetworkRetry(async () => {
    const result = await storage.upload(path, bytes, { ...uploadOptions, upsert });
    if (result.error) throw result.error;
    return result;
  });
  try {
    await uploadWithRetry(Boolean(existingCertificate));
  } catch (error) {
    if (existingCertificate) throw error;
    // A prior request may have reached Storage even if its response was lost.
    // Retry the same per-operation path instead of creating another file.
    await uploadWithRetry(true);
  }

  if (existingCertificate) {
    const updateResult = await client
      .from("teacher_certificates")
      .update({ name: normalizedName, file_name: fileName })
      .eq("id", String(existingCertificate.id));
    throwIfError(updateResult, "Could not update certificate details.");
  } else try {
    const insertResult = await client.from("teacher_certificates").insert({
      teacher_id: userId,
      name: normalizedName,
      file_url: path,
      file_name: fileName,
    });
    throwIfError(insertResult, "Could not save certificate details.");
  } catch (error) {
    const cleanup = await storage.remove([path]);
    if (cleanup.error) {
      const reason = cleanup.error.message || "Could not remove the incomplete certificate upload.";
      throw new Error(`${error instanceof Error ? error.message : "Could not save certificate details."} ${reason}`);
    }
    throw error;
  }

  const refreshed = await client
    .from("teacher_certificates")
    .select("*")
    .eq("teacher_id", userId)
    .order("created_at", { ascending: false });
  throwIfError(refreshed, "Could not refresh teacher certificates.");
  return rows(refreshed.data);
}

export function getCertificateStoragePath(fileUrl: string): string | null {
  const path = privateStoragePath(fileUrl, "support-files", process.env.EXPO_PUBLIC_SUPABASE_URL ?? "https://ajyalalmaerifa.com");
  return path?.startsWith("certificates/") ? path : null;
}

export async function getCertificateOpenUrl(
  client: ProfileDataClient | null,
  fileUrl: string,
): Promise<string> {
  const path = getCertificateStoragePath(fileUrl);
  if (!path) throw new Error("Unsupported certificate storage URL.");
  if (!client) throw new Error("Certificate storage is unavailable.");

  const result = await createSignedCertificateUrl(client, path);
  throwIfError(result, "Could not prepare a secure certificate link.");
  if (!result.data?.signedUrl) throw new Error("Could not prepare a secure certificate link.");
  return result.data.signedUrl;
}

export async function restoreMissingTeacherCertificateFile(
  client: ProfileDataClient,
  userId: string,
  fileUrl: string,
  fileName: string,
  mimeType: string | null | undefined,
  bytes: ArrayBuffer,
): Promise<void> {
  if (!fileName) throw new Error("Choose the certificate image again.");
  if (bytes.byteLength > MAX_CERTIFICATE_BYTES) {
    throw new Error("The certificate file must be 10 MB or smaller.");
  }

  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  const imageTypes: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
  };
  const inferredMimeType = imageTypes[extension];
  if (!inferredMimeType || (mimeType && !CERTIFICATE_MIME_TYPES.has(mimeType)) || (mimeType && !mimeType.startsWith("image/"))) {
    throw new Error("Choose a JPG, PNG, or WebP certificate image.");
  }

  const path = getCertificateStoragePath(fileUrl);
  const segments = path?.split("/") ?? [];
  if (
    !path
    || segments.length < 3
    || segments[0] !== "certificates"
    || segments[1] !== userId
    || segments.some((segment) => !segment || segment === "." || segment === "..")
  ) {
    throw new Error("This certificate cannot be restored to its saved storage path.");
  }

  await withTransientNetworkRetry(async () => {
    const result = await client.storage
      .from("support-files")
      .upload(path, bytes, { contentType: mimeType ?? inferredMimeType, upsert: true });
    if (result.error) throw result.error;
    return result;
  });
}

function isTransientNetworkError(error: unknown, seen = new Set<object>()): boolean {
  if (typeof error === "string") {
    return /fetch failed|network request failed|stream.?reset|stream was reset|refused[\s_]+stream|econnreset|timed? ?out|timeout/i.test(error);
  }
  if (!error || typeof error !== "object" || seen.has(error)) return false;
  seen.add(error);

  const value = error as { message?: unknown; name?: unknown; cause?: unknown };
  const message = [value.name, value.message].filter((part) => typeof part === "string").join(" ");
  return /fetch failed|network request failed|stream.?reset|stream was reset|refused[\s_]+stream|econnreset|timed? ?out|timeout/i.test(message)
    || isTransientNetworkError(value.cause, seen);
}

async function withTransientNetworkRetry<T>(operation: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt === 2 || !isTransientNetworkError(error)) throw error;
      await new Promise<void>((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  throw lastError;
}

async function createSignedCertificateUrl(
  client: ProfileDataClient,
  path: string,
) {
  return withTransientNetworkRetry(async () => {
    const result = await client.storage.from("support-files").createSignedUrl(path, PRIVATE_FILE_TTL_SECONDS);
    if (result.error) throw result.error;
    return result;
  });
}

export async function deleteTeacherCertificate(
  client: ProfileDataClient,
  certificateId: string,
  knownFileUrl?: string,
): Promise<void> {
  let fileUrl: unknown = knownFileUrl;
  if (typeof fileUrl !== "string") {
    const recordResult = await client
      .from("teacher_certificates")
      .select("file_url")
      .eq("id", certificateId)
      .single();
    throwIfError(recordResult, "Could not locate the certificate.");
    fileUrl = record(recordResult.data).file_url;
  }
  const path = typeof fileUrl === "string" ? getCertificateStoragePath(fileUrl) : null;

  if (path) {
    const storageResult = await client.storage.from("support-files").remove([path]);
    throwIfError(storageResult, "Could not remove the certificate file. Its details were kept.");
  }

  const deleteResult = await client
    .from("teacher_certificates")
    .delete()
    .eq("id", certificateId);
  throwIfError(deleteResult, "Could not delete certificate details.");
}