import crypto from "node:crypto";

// Signs the one-action token embedded in incoming-call pushes. The native
// Android call screen uses it to decline a call server-side without opening
// the app and without a user session. Stateless: validity is bounded by the
// call itself, because the decline endpoint only updates rows still 'ringing'.
const secret = process.env.CALL_ACTION_SECRET ?? "";

export function signCallActionToken(callId: string): string | null {
  if (!secret) return null;
  return crypto.createHmac("sha256", secret).update(`call-action:${callId}`).digest("hex");
}

export function verifyCallActionToken(callId: string, token: string): boolean {
  const expected = signCallActionToken(callId);
  if (!expected || token.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}
