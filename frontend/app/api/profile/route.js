import { withSession } from "../../../server/auth";
import { nameSchema } from "../../../server/account-validation";
import { database } from "../../../../shared/db.js";
import { json, originAllowed, rate, readSmallJson } from "../../../server/http";

export const GET = withSession(async (request) => {
  const session = request.auth;
  const db = database();
  if (!db || !session?.user?.id) return json({ error: "SIGN_IN_REQUIRED" }, 401);
  const user = await db.user.findUnique({ where: { id: session.user.id },
    select: { displayName: true, credentials: { select: { username: true } } } });
  if (!user) return json({ error: "SIGN_IN_REQUIRED" }, 401);
  const rows = await db.playerResult.groupBy({ by: ["result"], where: { userId: session.user.id }, _count: { result: true } });
  return json({ name: user.displayName, username: user.credentials?.username ?? null,
    stats: Object.fromEntries(rows.map((row) => [row.result, row._count.result])) });
});

const updateProfile = withSession(async (request) => {
  const session = request.auth;
  const db = database();
  if (!db || !session?.user?.id) return json({ error: "SIGN_IN_REQUIRED" }, 401);
  if (!rate("profile:" + session.user.id, 12, 60_000)) return json({ error: "RATE_LIMIT" }, 429);
  const name = nameSchema.safeParse((await readSmallJson(request))?.name);
  if (!name.success) return json({ error: "INVALID_NAME" }, 400);
  const updated = await db.user.updateMany({ where: { id: session.user.id, authVersion: session.authVersion ?? 0 },
    data: { displayName: name.data } });
  if (updated.count === 0) return json({ error: "SIGN_IN_REQUIRED" }, 401);
  return json({ name: name.data });
});

export function PATCH(request, context) {
  if (!originAllowed(request)) return json({ error: "REQUEST_ORIGIN" }, 403);
  return updateProfile(request, context);
}
