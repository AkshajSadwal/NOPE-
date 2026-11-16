import { randomBytes, randomUUID } from "node:crypto";
import { auth, googleEnabled } from "../../../server/auth";
import { database } from "../../../server/db";
import { json, originAllowed, rate, requestAddress } from "../../../server/http";
import { issue, verify } from "../../../server/security";

export async function GET() {
  const session = await auth();
  return json({ user: session?.user ?? null, accounts: Boolean(process.env.DATABASE_URL), google: googleEnabled() });
}

export async function POST(request) {
  if (!originAllowed(request)) return json({ error: "REQUEST_ORIGIN" }, 403);
  if (!rate("socket-token:" + requestAddress(request), 120, 60_000)) return json({ error: "RATE_LIMIT" }, 429);
  const session = await auth();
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
  const response = json({ token, identity: { name: identity.name, type: identity.type } });
  if (guestCookie) response.cookies.set("ws-guest", guestCookie, {
    httpOnly: true, sameSite: "lax", path: "/", secure: (process.env.APP_ORIGIN || request.url).startsWith("https:"),
    maxAge: 30 * 24 * 60 * 60,
  });
  return response;
}
