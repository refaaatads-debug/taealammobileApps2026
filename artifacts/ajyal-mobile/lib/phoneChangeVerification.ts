/**
 * Phone-change verification: a profile phone only becomes the account's login
 * phone after the number proves itself by SMS code (Supabase phone_change).
 * Flow: startPhoneChangeVerification() -> user enters the code -> confirmPhoneChange().
 * Only after confirm should the caller write the new phone to profiles.phone.
 */

export const DUPLICATE_PHONE_MESSAGE_AR = 'رقم الجوال مسجل في حساب آخر';

/** Local digits without country code or leading zeros. "" when nothing usable. */
export function localPhoneDigits(value: string | null | undefined): string {
  const digits = (value ?? '').replace(/\D/g, '').replace(/^0+/, '');
  return (digits.startsWith('966') ? digits.slice(3) : digits).replace(/^0+/, '');
}

export function isValidSaudiMobile(localDigits: string): boolean {
  return /^5\d{8}$/.test(localDigits);
}

export function isDuplicatePhoneError(message: string): boolean {
  return /23505|duplicate|unique|already|in use|taken/i.test(message);
}

export type PhoneAuthClient = {
  auth: {
    getSession(): Promise<{ data: { session: { user?: { phone?: string | null } | null } | null } }>;
    updateUser(attributes: { phone: string }): Promise<{ error: { message: string } | null }>;
    verifyOtp(params: { phone: string; token: string; type: 'phone_change' }): Promise<{ error: { message: string } | null }>;
  };
};

/** The verified login phone on the auth account, as local digits ("" when none). */
export async function currentAuthPhoneLocal(client: PhoneAuthClient): Promise<string> {
  const { data } = await client.auth.getSession();
  return localPhoneDigits(data.session?.user?.phone);
}

/**
 * Starts the phone-change code if the number actually changed.
 * Returns 'same' when the account already uses this number, 'started' when a
 * code was sent to the new number. Throws an Arabic-message Error on failure
 * (duplicate numbers map to DUPLICATE_PHONE_MESSAGE_AR).
 */
export async function startPhoneChangeVerification(
  client: PhoneAuthClient,
  newLocalDigits: string,
): Promise<'same' | 'started'> {
  const current = await currentAuthPhoneLocal(client);
  if (current === newLocalDigits) return 'same';
  const { error } = await client.auth.updateUser({ phone: `+966${newLocalDigits}` });
  if (error) {
    throw new Error(isDuplicatePhoneError(error.message) ? DUPLICATE_PHONE_MESSAGE_AR : error.message);
  }
  return 'started';
}

/** Confirms the code texted to the new number. Throws an Arabic-message Error on failure. */
export async function confirmPhoneChange(
  client: PhoneAuthClient,
  newLocalDigits: string,
  code: string,
): Promise<void> {
  const { error } = await client.auth.verifyOtp({
    phone: `+966${newLocalDigits}`,
    token: code.trim(),
    type: 'phone_change',
  });
  if (error) {
    throw new Error(isDuplicatePhoneError(error.message) ? DUPLICATE_PHONE_MESSAGE_AR : error.message);
  }
}
