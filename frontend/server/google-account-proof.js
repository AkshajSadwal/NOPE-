import { verify } from "../../shared/security.js";

export const googleProofAudience = "google-account-proof";
export const googleProofCookie = "ws-google-account-proof";
export const googleProofPath = "/api/auth/callback/google";
export const googleProofReturn = "/?signin=1&verifyGoogle=1";
export const googleProofMaxAge = 300;
export const googleFreshProofEnabled = () => process.env.GOOGLE_FRESH_PROOF === "1";

export function activeGoogleProof(authTime, now) {
  return Number.isSafeInteger(authTime) && authTime * 1000 <= now + 5000 &&
    now - authTime * 1000 < googleProofMaxAge * 1000;
}

export async function verifyGoogleAccountCallback(db, cookie, account, profile, now = Date.now()) {
  const subject = account?.providerAccountId;
  if (!googleFreshProofEnabled() || !db || account?.provider !== "google" || !subject ||
      profile?.sub !== subject || profile.email_verified !== true || !activeGoogleProof(profile.auth_time, now)) return null;

  const intent = await verify(cookie, googleProofAudience, now).catch(() => null);
  if (!intent || intent.subject !== subject) return null;
  const owner = await db.user.findUnique({ where: { id: intent.sub }, select: {
    id: true, displayName: true, authVersion: true, google: { select: { sub: true, verified: true } },
  } });
  if (owner?.id !== intent.sub || owner.authVersion !== intent.authVersion || owner.google?.sub !== subject ||
      owner.google.verified !== true) return null;
  return { sub: owner.id, name: owner.displayName, kind: "google", authVersion: owner.authVersion, googleProofAt: profile.auth_time };
}
