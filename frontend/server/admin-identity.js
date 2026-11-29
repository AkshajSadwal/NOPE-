export async function adminIdentity(session, db) {
  const user = session?.user;
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (!adminEmail || !db || session?.authorityUnavailable || user?.kind !== "google" || !user.id) return null;
  const record = await db.user.findUnique({ where: { id: user.id }, select: { id: true, authVersion: true,
    google: { select: { userId: true, email: true, verified: true } } } });
  const google = record?.google;
  if (record?.id !== user.id || (record.authVersion ?? 0) !== (session.authVersion ?? 0) ||
    google?.userId !== user.id || google?.verified !== true ||
    typeof google?.email !== "string" || google.email.trim().toLowerCase() !== adminEmail) return null;
  return record.id;
}