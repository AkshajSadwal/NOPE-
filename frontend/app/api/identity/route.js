import { randomBytes, randomUUID } from "node:crypto";
import { withSession, googleEnabled } from "../../../server/auth";
import { database } from "../../../../shared/db.js";
import { socketOrigin } from "../../../../shared/origins.js";
import { json, originAllowed, rate, requestAddress } from "../../../server/http";
import { issue, verify } from "../../../../shared/security.js";
import { adminIdentity } from "../../../server/admin-identity.js";

// The Auth.js wrapper forwards Set-Cookie, including deletion of unreadable session chunks.
export const GET = withSession(async (request) => {
  const db = database();
  const sessionUser = request.auth?.user;
  const record = sessionUser?.id && db ? await db.user.findUnique({ where: { id: sessionUser.id },
    select: { displayName: true } }) : null;
  const user = record ? { ...sessionUser, name: record.displayName } : null;
  const canAdmin = user ? Boolean(await adminIdentity(request.auth, db).catch(() => null)) : false;
  return json({ user, accounts: Boolean(db), google: googleEnabled(), canAdmin });
});

const createIdentity = withSession(async (request) => {
  const session = request.auth;
  let identity;
  let guestCookie;
  if (session?.user?.id) {
    const user = await database()?.user.findUnique({ where: { id: session.user.id }, select: { displayName: true } });
    if (!user) return json({ error: "ACCOUNT_UNAVAILABLE" }, 401);
    identity = { id: session.user.id, name: user.displayName, type: session.user.kind };
  } else {
    const previous = request.cookies.get("ws-guest")?.value;
    const guest = previous ? await verify(previous, "guest").catch(() => null) : null;
    identity = { id: guest?.sub ?? "guest:" + randomUUID(),
      name: guest?.name ?? "guest-" + randomBytes(3).toString("hex").toUpperCase(), type: "guest" };
    if (!guest) guestCookie = await issue(identity.id, "guest", { name: identity.name }, "30d");
  }
  const token = await issue(identity.id, "socket", { name: identity.name, type: identity.type }, "3m");
  const response = json({ token, socketUrl: socketOrigin(), identity });
  if (guestCookie) response.cookies.set("ws-guest", guestCookie, {
    httpOnly: true, sameSite: "lax", path: "/", secure: (process.env.APP_ORIGIN || request.url).startsWith("https:"),
    maxAge: 30 * 24 * 60 * 60,
  });
  return response;
});

export function POST(request, context) {
  if (!originAllowed(request)) return json({ error: "REQUEST_ORIGIN" }, 403);
  if (!rate("socket-token:" + requestAddress(request), 120, 60_000)) return json({ error: "RATE_LIMIT" }, 429);
  return createIdentity(request, context);
}
