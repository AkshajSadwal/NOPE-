export const SOCKET_CHECK_MS = 15_000;
export const SOCKET_CHECK_GRACE_MS = 5_000;

export const accountKind = (kind) => kind === "credentials" || kind === "google";

export async function activeAccount(db, id, kind, version) {
  if (!db || !id || !accountKind(kind) || !Number.isInteger(version) || version < 0) return null;
  const user = await db.user.findUnique({ where: { id }, select: {
    displayName: true, authVersion: true, credentials: { select: { userId: true } },
    google: { select: { userId: true, verified: true } },
  } });
  if (!user || user.authVersion !== version) return null;
  if (kind === "credentials" ? user.credentials?.userId !== id : user.google?.userId !== id || user.google.verified !== true) return null;
  return user;
}

export function socketAuthority(claims) {
  const { sub: id, name, type, exp, authVersion = 0, authorityExpiresAt = exp * 1000 } = claims;
  if (!Number.isSafeInteger(authorityExpiresAt) || typeof name !== "string" || name.length > 100) return null;
  if (type === "guest") {
    if (!id.startsWith("guest:")) return null;
  } else if (!accountKind(type) || id.startsWith("guest:") || !Number.isInteger(authVersion) || authVersion < 0) {
    return null;
  }
  return { id, name, type, authVersion, expires: authorityExpiresAt };
}
