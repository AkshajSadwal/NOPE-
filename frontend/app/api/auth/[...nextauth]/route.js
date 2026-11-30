import { handlers } from "../../../../server/auth";
import { json } from "../../../../server/http";
import { googleProofCookie, googleProofPath } from "../../../../server/google-account-proof.js";

function clearGoogleIntent(response, request) {
  const secure = (process.env.APP_ORIGIN || request.url).startsWith("https:") ? "; Secure" : "";
  const headers = new Headers(response.headers);
  headers.append("Set-Cookie", googleProofCookie + "=; Path=" + googleProofPath + "; Max-Age=0; HttpOnly; SameSite=Lax" + secure);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export async function GET(request) {
  const response = await handlers.GET(request);
  return request.nextUrl.pathname === googleProofPath && request.cookies.has(googleProofCookie)
    ? clearGoogleIntent(response, request) : response;
}

export async function POST(request) {
  const length = request.headers.get("content-length");
  if (!length || !/^\d{1,5}$/u.test(length) || Number(length) > 16_384) {
    return json({ error: "REQUEST_TOO_LARGE" }, 413);
  }
  const response = await handlers.POST(request);
  const path = request.nextUrl.pathname;
  return path === "/api/auth/signin/google" || (path === googleProofPath && request.cookies.has(googleProofCookie))
    ? clearGoogleIntent(response, request) : response;
}
