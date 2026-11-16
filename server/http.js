import { NextResponse } from "next/server";
import { limiter, sameOrigin } from "./security.js";

export const json = (body, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
export const rate = limiter();
export const requestAddress = (request) => request.headers.get("x-word-survival-ip") || "local";
export const originAllowed = (request) => sameOrigin(request.headers.get("origin"),
  request.headers.get("host"), new URL(request.url).protocol === "https:");

export async function readSmallJson(request, limit = 4096) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let value = "";
  try {
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) return JSON.parse(value + decoder.decode());
      length += chunk.length;
      if (length > limit) {
        await reader.cancel();
        return null;
      }
      value += decoder.decode(chunk, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
