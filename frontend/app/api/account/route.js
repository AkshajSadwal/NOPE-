import { withSession } from "../../../server/auth.js";
import { accountAction, applyAccountAction } from "../../../server/account-actions.js";
import { json, originAllowed, rate, readSmallJson } from "../../../server/http.js";
import { database } from "../../../../shared/db.js";

const act = withSession(async (request) => {
  const db = database();
  const session = request.auth;
  if (!db || !session?.user?.id) return json({ error: "SIGN_IN_REQUIRED" }, 401);
  if (!rate("account-action:" + session.user.id, 8, 60_000)) return json({ error: "RATE_LIMIT" }, 429);
  const parsed = accountAction.safeParse(await readSmallJson(request));
  if (!parsed.success) return json({ error: "INVALID_ACCOUNT_ACTION" }, 400);
  try {
    const result = await applyAccountAction(db, session, parsed.data);
    if (result.error) return json(result, result.error === "SIGN_IN_REQUIRED" ? 401 : 403);
    if (result.account) {
      const response = json({ version: 1, ...result.account });
      response.headers.set("Content-Disposition", 'attachment; filename="nope-account.json"');
      return response;
    }
    return json(result);
  } catch (error) {
    console.error("Account operation failed", error.code ?? error.name);
    return json({ error: "ACCOUNT_UNAVAILABLE" }, 503);
  }
});

export function POST(request, context) {
  if (!originAllowed(request)) return json({ error: "REQUEST_ORIGIN" }, 403);
  return act(request, context);
}
