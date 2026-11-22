import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import argon2 from "argon2";
import { z } from "zod";
import { database } from "../../shared/db.js";
import { requestAddress } from "./http.js";
import { limiter } from "../../shared/security.js";
import { configureAuthSecret } from "../auth-environment.js";
import { nameSchema, passwordSchema, usernameSchema } from "./account-validation.js";

export const googleEnabled = () => Boolean(process.env.DATABASE_URL && process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);
const throttle = limiter();
let dummyHash;

async function googleUser(account, profile) {
  const db = database();
  const email = typeof profile?.email === "string" ? profile.email.trim().toLowerCase() : "";
  const sub = account.providerAccountId;
  if (!db || !email || profile.email_verified !== true || !sub || profile.sub !== sub) {
    throw new Error("Google account is missing its verified identity.");
  }
  const name = nameSchema.safeParse(typeof profile.name === "string"
    ? [...profile.name].slice(0, 24).join("") : "");
  const profileName = name.success ? name.data : "Google Player";
  // Upsert only by Google's immutable subject. The email unique constraint rejects cross-account collisions.
  return db.googleAccount.upsert({
    where: { sub },
    create: { sub, email, verified: true, profileName, user: { create: { displayName: profileName } } },
    update: { email, verified: true, profileName },
    include: { user: true },
  });
}

const { handlers, auth } = NextAuth(() => {
  // Next.js can evaluate an Auth.js route in a separate server process from the
  // workspace CLI. Ensure its secret exists at the exact point auth config runs.
  configureAuthSecret();
  return {
  secret: process.env["AUTH_SECRET"] || process.env["NEXTAUTH_SECRET"],
  session: { strategy: "jwt", maxAge: 7 * 24 * 60 * 60 },
  pages: { signIn: "/", error: "/" },
  providers: [
    Credentials({
      credentials: { username: {}, password: {} },
      async authorize(values, request) {
        const db = database();
        if (!db || !throttle("address:" + requestAddress(request), 20, 60_000)) return null;
        const input = z.object({ username: usernameSchema, password: passwordSchema }).safeParse(values);
        if (!input.success || !throttle("user:" + input.data.username, 8, 60_000)) return null;
        const credential = await db.credential.findUnique({ where: { username: input.data.username }, include: { user: true } });
        dummyHash ??= argon2.hash("Word Survival dummy credential");
        const valid = await argon2.verify(credential?.passwordHash ?? await dummyHash, input.data.password);
        if (!valid || !credential) return null;
        return { id: credential.userId, name: credential.user.displayName };
      },
    }),
    ...(googleEnabled() ? [Google] : []),
  ],
  callbacks: {
    redirect({ url, baseUrl }) {
      // NextRequest normalizes numeric loopback to localhost. Keep the configured
      // browser origin so a successful login can return to its original invite.
      const origin = new URL(process.env.AUTH_URL ?? process.env.NEXTAUTH_URL ?? baseUrl).origin;
      try {
        const target = new URL(url, origin);
        if (target.origin === origin) return target.href;
      } catch { /* Fall back to the configured game origin. */ }
      return origin;
    },
    async jwt({ token, user, account, profile }) {
      if (account?.provider === "google") {
        const entry = await googleUser(account, profile);
        return { sub: entry.userId, name: entry.user.displayName, kind: "google" };
      }
      if (user) return { sub: user.id, name: user.name, kind: "credentials" };
      return token;
    },
    session({ session, token }) {
      session.user = { id: token.sub, name: token.name, kind: token.kind };
      return session;
    },
  },
  };
});

export { auth, handlers };

export function withSession(handler) {
  // Auth.js returns a promise for the wrapper when using lazy configuration.
  const route = auth(handler);
  return async (request, context) => (await route)(request, context);
}
