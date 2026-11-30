import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { issue } from "../shared/security.js";
import { googleProofAudience, googleProofCookie, googleProofPath, googleProofReturn } from "../frontend/server/google-account-proof.js";

const fixture = vi.hoisted(() => ({ signIn: vi.fn(), db: null, session: null, provider: null, callbackUrl: null, token: null }));
vi.mock("../shared/db.js", () => ({ database: () => fixture.db }));
vi.mock("next-auth", () => ({
  default: (config) => ({
    auth: (handler) => (request) => {
      request.auth = fixture.session;
      return handler(request);
    },
    signIn: fixture.signIn,
    handlers: {
      async GET(request) {
        const { callbacks } = config(request);
        const baseUrl = request.nextUrl.origin;
        const callback = await callbacks.redirect({ url: fixture.callbackUrl, baseUrl });
        const response = (location) => new Response(null, { status: 302, headers: { Location: location,
          "Set-Cookie": "oauth-fixture=; Max-Age=0; Path=/" } });
        if (!fixture.provider) return Response.redirect(baseUrl + "/?error=AccessDenied", 302);
        const allowed = await callbacks.signIn(fixture.provider);
        if (typeof allowed === "string") return response(await callbacks.redirect({ url: allowed, baseUrl }));
        fixture.token = await callbacks.jwt(fixture.provider);
        return response(callback);
      },
    },
  }),
}));

import { POST as beginVerification } from "../frontend/app/api/account/google/route.js";
import { GET as googleCallback } from "../frontend/app/api/auth/[...nextauth]/route.js";

const origin = "https://nope.example.invalid";
const accountId = "google-fixture-user";
const subject = "google-fixture-subject";
const owner = { id: accountId, displayName: "Synthetic Owner", authVersion: 0, google: { sub: subject, verified: true } };

let requestTime = Date.now();
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(requestTime += 60_001);
  vi.stubEnv("APP_ORIGIN", origin);
  vi.stubEnv("AUTH_URL", origin);
  vi.stubEnv("AUTH_SECRET", "local-synthetic-auth-secret-for-fixture");
  vi.stubEnv("SOCKET_SECRET", "local-synthetic-socket-secret-for-fixture");
  vi.stubEnv("DATABASE_URL", "synthetic-config-only");
  vi.stubEnv("AUTH_GOOGLE_ID", "synthetic-client");
  vi.stubEnv("AUTH_GOOGLE_SECRET", "synthetic-client-only");
  vi.stubEnv("GOOGLE_FRESH_PROOF", "");
  fixture.signIn.mockReset().mockResolvedValue("https://accounts.google.com/o/oauth2/v2/auth");
  fixture.db = {
    googleAccount: {
      findUnique: vi.fn().mockResolvedValue({ sub: subject, verified: true, user: { authVersion: 0 } }),
      upsert: vi.fn().mockResolvedValue({ userId: accountId, user: owner }),
    },
    user: { findUnique: vi.fn().mockResolvedValue(owner) },
  };
  fixture.session = { user: { id: accountId, kind: "google" }, authVersion: 0 };
  fixture.provider = {
    account: { provider: "google", providerAccountId: subject },
    profile: { sub: subject, email: "owner@example.invalid", email_verified: true, auth_time: Math.floor(Date.now() / 1000) },
  };
  fixture.callbackUrl = googleProofReturn;
  fixture.token = null;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function begin(requestOrigin = origin) {
  return beginVerification(new NextRequest(origin + "/api/account/google", { method: "POST", headers: { Origin: requestOrigin } }));
}
async function callback(cookie) {
  return googleCallback(new NextRequest(origin + googleProofPath, {
    headers: cookie ? { Cookie: googleProofCookie + "=" + cookie } : {},
  }));
}
async function createIntent() {
  vi.stubEnv("GOOGLE_FRESH_PROOF", "1");
  const response = await begin();
  expect(response.status).toBe(200);
  return response.cookies.get(googleProofCookie).value;
}

it("starts only for a verified same-origin Google session and binds success to its subject", async () => {
  expect((await begin()).status).toBe(403);
  vi.stubEnv("GOOGLE_FRESH_PROOF", "1");
  expect((await begin("https://other.example.invalid")).status).toBe(403);
  fixture.session = null;
  expect((await begin()).status).toBe(401);
  expect(fixture.signIn).not.toHaveBeenCalled();

  fixture.session = { user: { id: accountId, kind: "google" }, authVersion: 0 };
  const response = await begin();
  expect(response.status).toBe(200);
  expect(response.headers.get("set-cookie")).toMatch(/Path=\/api\/auth\/callback\/google;.*Max-Age=300;.*Secure;.*HttpOnly;.*SameSite=lax/iu);
  expect(fixture.signIn).toHaveBeenCalledWith("google", { redirect: false, redirectTo: googleProofReturn },
    { prompt: "select_account", claims: expect.stringContaining("auth_time") });
  const success = await callback(response.cookies.get(googleProofCookie).value);
  expect(new URL(success.headers.get("location")).searchParams.get("verifyGoogle")).toBe("1");
  expect(success.headers.getSetCookie()).toEqual(expect.arrayContaining([
    "oauth-fixture=; Max-Age=0; Path=/", expect.stringMatching(new RegExp("^" + googleProofCookie + "=;.*Max-Age=0")),
  ]));
  expect(fixture.token).toMatchObject({ sub: accountId, googleProofAt: fixture.provider.profile.auth_time, authVersion: 0 });
  expect(fixture.db.googleAccount.upsert).not.toHaveBeenCalled();
});

it("keeps normal Google sign-in available without granting account-action proof", async () => {
  fixture.callbackUrl = "/?signin=1";
  const response = await callback();
  expect(response.headers.get("location")).toBe(origin + "/?signin=1");
  expect(fixture.db.googleAccount.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { sub: subject } }));
  expect(fixture.token).toMatchObject({ sub: accountId, kind: "google", authVersion: 0 });
  expect(fixture.token).not.toHaveProperty("googleProofAt");
});

it.each(["wrong subject", "stale authentication", "unverified subject", "revoked account", "missing intent", "expired intent"])(
  "issues no new session for a verification with %s", async (failure) => {
    let intent = await createIntent();
    if (failure === "wrong subject") {
      fixture.provider.account.providerAccountId = "other-subject";
      fixture.provider.profile.sub = "other-subject";
    }
    if (failure === "stale authentication") fixture.provider.profile.auth_time -= 300;
    if (failure === "unverified subject") fixture.provider.profile.email_verified = false;
    if (failure === "revoked account") fixture.db.user.findUnique.mockResolvedValue({ ...owner, authVersion: 1 });
    if (failure === "missing intent") intent = undefined;
    if (failure === "expired intent") {
      intent = await issue(accountId, googleProofAudience, { subject, authVersion: 0 }, Math.floor(Date.now() / 1000) - 1);
    }
    const response = await callback(intent);
    expect(new URL(response.headers.get("location")).searchParams.get("error")).toBe("GoogleAccountProof");
    expect(fixture.token).toBeNull();
    expect(fixture.db.googleAccount.upsert).not.toHaveBeenCalled();
  },
);

it("clears the verification request when Google cancels without granting proof", async () => {
  const intent = await createIntent();
  fixture.provider = null;
  const response = await callback(intent);
  expect(response.headers.get("location")).toBe(origin + "/?error=AccessDenied");
  expect(response.headers.get("set-cookie")).toContain(googleProofCookie + "=;");
  expect(fixture.token).toBeNull();
  expect(fixture.db.user.findUnique).not.toHaveBeenCalled();
});
