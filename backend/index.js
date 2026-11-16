import { createServer } from "node:http";
import { loadEnvironment, requireSecret } from "../shared/environment.js";

loadEnvironment();
requireSecret("SOCKET_SECRET");
const [{ defaults }, { loadCatalog }, { createAudit }, { realtime }] = await Promise.all([
  import("./game/settings.js"), import("./game/categories.js"), import("./server/audit.js"), import("./server/realtime.js"),
]);
const hostname = process.env.BACKEND_HOST || "localhost";
const port = Number(process.env.BACKEND_PORT || 3001);
const catalog = loadCatalog(defaults);
const log = await createAudit();
const http = createServer((request, response) => {
  if (request.method === "GET" && request.url === "/health") {
    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end('{"status":"ok"}');
    return;
  }
  response.writeHead(404).end();
});
http.requestTimeout = 20_000;
const clock = {
  now: () => performance.timeOrigin + performance.now(),
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (timer) => clearTimeout(timer),
};
const { rooms, io } = realtime(http, { clock, settings: defaults, catalog, audit: log.audit });
http.on("error", (error) => {
  console.error("Backend listener failed", error.code ?? error.name);
  process.exit(1);
});
http.listen(port, hostname, () => console.log("Word Survival backend is listening at http://" + hostname + ":" + port));

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(1), 8000).unref();
  rooms.shutdown();
  await Promise.allSettled([io.close(), log.flush()]);
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
