const adminEmail = "admin@example.invalid";

export async function adminIdentity(session, db) {
  const user = session?.user;
  if (!db || user?.kind !== "google" || !user.id) return null;
  const record = await db.user.findUnique({ where: { id: user.id }, select: { id: true,
    google: { select: { userId: true, email: true, verified: true } } } });
  const google = record?.google;
  if (record?.id !== user.id || google?.userId !== user.id || google.verified !== true ||
    google.email.trim().toLowerCase() !== adminEmail) return null;
  return record.id;
}
