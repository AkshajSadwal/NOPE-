import { signIn, withSession, googleEnabled } from "../../../../server/auth.js";
import { googleFreshProofEnabled, googleProofAudience, googleProofCookie, googleProofMaxAge,
  googleProofPath, googleProofReturn } from "../../../../server/google-account-proof.js";
import { json, originAllowed, rate } from "../../../../server/http.js";
import { database } from "../../../../../shared/db.js";
import { issue } from "../../../../../shared/security.js";

const start = withSession(async (request) => {
  const session = request.auth;
  if (!session?.user?.id) return json({ error: "SIGN_IN_REQUIRED" }, 401);
  if (!googleEnabled() || !googleFreshProofEnabled()) return json({ error: "GOOGLE_PROOF_UNAVAILABLE" }, 403);
  if (session.user.kind !== "google") return json({ error: "INVALID_ACCOUNT_PROOF" }, 403);
  if (!rate("google-proof:" + session.user.id, 4, 60_000)) return json({ error: "RATE_LIMIT" }, 429);

  try {
    const account = await database().googleAccount.findUnique({ where: { userId: session.user.id }, select: {
      sub: true, verified: true, user: { select: { authVersion: true } },
    } });
    if (!account?.verified || account.user.authVersion !== session.authVersion) return json({ error: "SIGN_IN_REQUIRED" }, 401);
    const url = await signIn("google", { redirect: false, redirectTo: googleProofReturn }, {
      prompt: "select_account", claims: JSON.stringify({ id_token: { auth_time: { essential: true } } }),
    });
    if (new URL(url).origin !== "https://accounts.google.com") return json({ error: "GOOGLE_PROOF_UNAVAILABLE" }, 503);

    const expires = Math.floor(Date.now() / 1000) + googleProofMaxAge;
    const intent = await issue(session.user.id, googleProofAudience, { subject: account.sub, authVersion: session.authVersion }, expires);
    const response = json({ url });
    response.cookies.set(googleProofCookie, intent, {
      path: googleProofPath, httpOnly: true, sameSite: "lax", maxAge: googleProofMaxAge,
      secure: (process.env.APP_ORIGIN || request.url).startsWith("https:"),
    });
    return response;
  } catch {
    return json({ error: "GOOGLE_PROOF_UNAVAILABLE" }, 503);
  }
});

export function POST(request, context) {
  if (!originAllowed(request)) return json({ error: "REQUEST_ORIGIN" }, 403);
  return start(request, context);
}
