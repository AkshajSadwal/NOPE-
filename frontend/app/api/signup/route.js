import argon2 from "argon2";
import { z } from "zod";
import { nameSchema, passwordSchema, usernameSchema } from "../../../server/auth";
import { database } from "../../../../shared/db.js";
import { json, originAllowed, rate, readSmallJson, requestAddress } from "../../../server/http";

const schema = z.object({ username: usernameSchema, password: passwordSchema, name: nameSchema.optional() });

export async function POST(request) {
  if (!originAllowed(request)) return json({ error: "REQUEST_ORIGIN" }, 403);
  const db = database();
  if (!db) return json({ error: "ACCOUNTS_DISABLED" }, 503);
  if (!rate("signup:" + requestAddress(request), 6, 60_000)) return json({ error: "RATE_LIMIT" }, 429);
  const parsed = schema.safeParse(await readSmallJson(request));
  if (!parsed.success) return json({ error: "INVALID_ACCOUNT" }, 400);
  const { username, password, name } = parsed.data;
  try {
    await db.user.create({ data: { displayName: name ?? username,
      credentials: { create: { username, passwordHash: await argon2.hash(password) } } } });
    return json({ ok: true }, 201);
  } catch (error) {
    if (error.code === "P2002") return json({ error: "USERNAME_TAKEN" }, 409);
    console.error("Account creation failed", error.code ?? error.name);
    return json({ error: "ACCOUNT_UNAVAILABLE" }, 503);
  }
}
