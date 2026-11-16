import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import env from "@next/env";
import next from "next";

const dev = process.env.NODE_ENV !== "production";
env.loadEnvConfig(process.cwd(), dev);
if (process.env.DATABASE_URL && (process.env.AUTH_SECRET?.length ?? 0) < 32) {
  throw new Error("Set AUTH_SECRET to at least 32 characters before enabling accounts.");
}
if (process.env.SOCKET_SECRET && process.env.SOCKET_SECRET.length < 32) throw new Error("SOCKET_SECRET must be at least 32 characters.");
process.env.AUTH_SECRET ||= randomBytes(48).toString("base64url");
process.env.SOCKET_SECRET ||= randomBytes(48).toString("base64url");

const [{ defaults }, { loadCatalog }, { createAudit }, { realtime }] = await Promise.all([
  import("./game/settings.js"), import("./game/categories.js"), import("./server/audit.js"), import("./server/realtime.js"),
]);
const hostname = process.env.HOST || "localhost";
const port = Number(process.env.PORT || 3000);
const app = next({ dev, hostname, port, webpack: true });
const catalog = loadCatalog(defaults);
await app.prepare();

const log = await createAudit();
const handler = app.getRequestHandler();
const http = createServer((request, response) => {
  request.headers["x-word-survival-ip"] = request.socket.remoteAddress || "local";
  if (request.method === "POST" && request.url.startsWith("/api/auth/") &&
      (request.headers["transfer-encoding"] || Number(request.headers["content-length"] || 0) > 16_384)) {
    response.writeHead(413).end();
    return;
  }
  handler(request, response).catch((error) => {
    console.error("Request failed", error.name);
    if (!response.headersSent) response.writeHead(500);
    response.end("Unable to complete request");
  });
});
http.requestTimeout = 20_000;
const clock = {
  now: () => performance.timeOrigin + performance.now(),
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (timer) => clearTimeout(timer),
};
const { rooms, io } = realtime(http, { clock, settings: defaults, catalog, audit: log.audit });
http.on("error", (error) => {
  console.error("HTTP listener failed", error.code ?? error.name);
  process.exitCode = 1;
  app.close().catch(() => {}).finally(() => process.exit(1));
});
http.listen(port, hostname, () => console.log("Word Survival is listening at http://" + hostname + ":" + port));

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  const deadline = setTimeout(() => process.exit(1), 8000);
  deadline.unref();
  rooms.shutdown();
  await Promise.allSettled([io.close(), log.flush(), app.close()]);
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
