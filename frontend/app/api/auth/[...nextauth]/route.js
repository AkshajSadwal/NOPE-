import { handlers } from "../../../../server/auth";
import { json } from "../../../../server/http";

export const GET = handlers.GET;

export function POST(request) {
  const length = request.headers.get("content-length");
  if (!length || !/^\d{1,5}$/u.test(length) || Number(length) > 16_384) {
    return json({ error: "REQUEST_TOO_LARGE" }, 413);
  }
  return handlers.POST(request);
}
