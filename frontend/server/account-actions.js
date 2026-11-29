import argon2 from "argon2";
import { z } from "zod";
import { passwordSchema } from "./account-validation.js";

const proof = passwordSchema.optional();
export const accountAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("export"), password: proof }),
  z.strictObject({ action: z.literal("delete"), password: proof, confirm: z.literal("DELETE") }),
  z.strictObject({ action: z.literal("change-password"), password: passwordSchema, newPassword: passwordSchema }),
]);

export const googleFreshProofEnabled = () => process.env.GOOGLE_FRESH_PROOF === "1";

export async function applyAccountAction(db, session, input, now = Date.now()) {
  const id = session.user.id;
  const version = session.authVersion ?? 0;
  const account = await db.user.findUnique({ where: { id }, select: {
    id: true, displayName: true, createdAt: true, authVersion: true,
    credentials: { select: { username: true, passwordHash: true } },
    google: { select: { email: true, profileName: true, verified: true } },
  } });
  if (!account || account.authVersion !== version) return { error: "SIGN_IN_REQUIRED" };
  if (session.user.kind === "credentials" && account.credentials) {
    if (!input.password || !await argon2.verify(account.credentials.passwordHash, input.password)) return { error: "INVALID_ACCOUNT_PROOF" };
  } else if (session.user.kind === "google" && account.google?.verified && input.action !== "change-password") {
    // Only the validated Google sign-in callback can set this signed session claim.
    if (!googleFreshProofEnabled()) return { error: "GOOGLE_PROOF_UNAVAILABLE" };
    const authTime = session.googleAuthTime * 1000;
    if (!Number.isSafeInteger(authTime) || authTime > now + 5000 || now - authTime >= 5 * 60_000) {
      return { error: "GOOGLE_PROOF_REQUIRED" };
    }
  } else {
    return { error: "INVALID_ACCOUNT_PROOF" };
  }
  if (input.action === "export") {
    const results = await db.playerResult.findMany({ where: { userId: id }, orderBy: { matchId: "asc" },
      select: { matchId: true, result: true, match: { select: { endedAt: true } } } });
    return { account: { id, name: account.displayName, createdAt: account.createdAt,
      username: account.credentials?.username ?? null, google: account.google, results } };
  }
  if (input.action === "delete") {
    const { count } = await db.user.deleteMany({ where: { id, authVersion: version } });
    return count ? { ok: true } : { error: "SIGN_IN_REQUIRED" };
  }
  const passwordHash = await argon2.hash(input.newPassword, { type: argon2.argon2id });
  return db.$transaction(async (tx) => {
    const updated = await tx.user.updateMany({ where: { id, authVersion: version }, data: { authVersion: { increment: 1 } } });
    if (!updated.count) return { error: "SIGN_IN_REQUIRED" };
    await tx.credential.update({ where: { userId: id }, data: { passwordHash } });
    return { ok: true };
  });
}
