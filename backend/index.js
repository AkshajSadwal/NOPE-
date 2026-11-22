import { createServer } from "node:http";
import { loadEnvironment, requireSecret } from "../shared/environment.js";
import { loadVoices } from "./server/voices.js";
import { database } from "../shared/db.js";
import { loadGameConfig } from "../shared/game-config.js";

loadEnvironment();
requireSecret("SOCKET_SECRET");
const [{ defaults }, { loadCatalog }, { createAudit }, { realtime }] = await Promise.all([
  import("./game/settings.js"), import("./game/categories.js"), import("./server/audit.js"), import("./server/realtime.js"),
]);
const hostname = process.env.BACKEND_HOST || "localhost";
const port = Number(process.env.BACKEND_PORT || 3001);
const catalog = loadCatalog(defaults);
const { events } = await import("./game/events.js");
const voices = loadVoices(events);
if (voices.unmatched.length || voices.missing.length) {
  console.warn("Announcement voices", { unmatched: voices.unmatched, missing: voices.missing });
}
const log = await createAudit();
const http = createServer((request, response) => {
  if (voices.serve(request, response)) return;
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
const db = database();
const { rooms, io } = realtime(http, { clock, settings: { ...defaults, voices }, catalog, audit: log.audit,
  readConfig: db ? () => loadGameConfig(db) : undefined });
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
