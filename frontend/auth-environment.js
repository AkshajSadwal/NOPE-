import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { projectRoot } from "../shared/environment.js";

export function configureAuthSecret(env = process.env, root = projectRoot) {
  const configured = env.AUTH_SECRET || env.NEXTAUTH_SECRET;
  if (configured) {
    if (configured.length < 32) throw new Error("AUTH_SECRET (or NEXTAUTH_SECRET) must be at least 32 characters.");
    env.AUTH_SECRET = configured;
    return;
  }

  if (env.NODE_ENV === "production") throw new Error("Set a stable AUTH_SECRET or NEXTAUTH_SECRET in production.");
  const file = resolve(root, ".local-data", "auth-secret");
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(file, randomBytes(48).toString("base64url"), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  env.AUTH_SECRET = readFileSync(file, "utf8").trim();
  if (env.AUTH_SECRET.length < 32) {
    throw new Error("The local Auth.js key is incomplete. Configure AUTH_SECRET or restore the local key.");
  }
}
