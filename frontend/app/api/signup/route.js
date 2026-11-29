import argon2 from "argon2";
import { registrationSchema } from "../../../server/account-validation";
import { database } from "../../../../shared/db.js";
import { json, originAllowed, rate, readSmallJson, requestAddress } from "../../../server/http";

const validationErrors = {
  username: "INVALID_USERNAME", name: "INVALID_NAME", password: "INVALID_PASSWORD", confirmPassword: "CONFIRM_PASSWORD",
};

export async function POST(request) {
  if (!originAllowed(request)) return json({ error: "REQUEST_ORIGIN" }, 403);
  const db = database();
  if (!db) return json({ error: "ACCOUNTS_DISABLED" }, 503);
  const address = requestAddress(request);
  if (!rate("signup:" + address, address === "direct" ? 48 : 6, 60_000)) return json({ error: "RATE_LIMIT" }, 429);
  const parsed = registrationSchema.safeParse(await readSmallJson(request));
  if (!parsed.success) return json({ error: validationErrors[parsed.error.issues[0]?.path[0]] ?? "INVALID_ACCOUNT" }, 400);
  const { username, password, name } = parsed.data;
  if (!rate("signup-user:" + username, 4, 60_000)) return json({ error: "RATE_LIMIT" }, 429);
  try {
    await db.user.create({ data: { displayName: name,
      credentials: { create: { username, passwordHash: await argon2.hash(password, { type: argon2.argon2id }) } } } });
    return json({ ok: true }, 201);
  } catch (error) {
    if (error.code === "P2002") return json({ error: "USERNAME_TAKEN" }, 409);
    console.error("Account creation failed", error.code ?? error.name);
    return json({ error: "ACCOUNT_UNAVAILABLE" }, 503);
  }
}
