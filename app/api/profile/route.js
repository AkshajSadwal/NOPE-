import { auth, nameSchema } from "../../../server/auth";
import { database } from "../../../server/db";
import { json, originAllowed, rate, readSmallJson } from "../../../server/http";

export async function GET() {
  const session = await auth();
  const db = database();
  if (!db || !session?.user?.id) return json({ error: "SIGN_IN_REQUIRED" }, 401);
  const user = await db.user.findUnique({ where: { id: session.user.id }, select: { displayName: true } });
  if (!user) return json({ error: "SIGN_IN_REQUIRED" }, 401);
  const rows = await db.playerResult.groupBy({ by: ["result"], where: { userId: session.user.id }, _count: { result: true } });
  return json({ name: user.displayName, stats: Object.fromEntries(rows.map((row) => [row.result, row._count.result])) });
}

export async function PATCH(request) {
  if (!originAllowed(request)) return json({ error: "REQUEST_ORIGIN" }, 403);
  const session = await auth();
  const db = database();
  if (!db || !session?.user?.id) return json({ error: "SIGN_IN_REQUIRED" }, 401);
  if (!rate("profile:" + session.user.id, 12, 60_000)) return json({ error: "RATE_LIMIT" }, 429);
  const name = nameSchema.safeParse((await readSmallJson(request))?.name);
  if (!name.success) return json({ error: "INVALID_NAME" }, 400);
  await db.user.update({ where: { id: session.user.id }, data: { displayName: name.data } });
  return json({ name: name.data });
}
