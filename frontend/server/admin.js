import { z } from "zod";
import { configDefaults, eventDefinitions, eventIds, loadGameConfig, saveGameConfig } from "../../shared/game-config.js";
import { database } from "../../shared/db.js";
import { withSession } from "./auth.js";
import { json, originAllowed, rate, readSmallJson, requestAddress } from "./http.js";
import { adminIdentity } from "./admin-identity.js";

const eventId = z.int().refine((id) => eventIds.includes(id));
const version = z.int().min(1).max(2_147_483_646);
const mutation = z.strictObject({ version, answerMode: z.enum(["TYPE", "SELECT"]), ordinaryEvents: z.boolean(),
  epicEvents: z.boolean(), enabledEventIds: z.array(eventId).max(eventIds.length), forcedEventId: eventId.nullable(),
}).refine(({ enabledEventIds }) => new Set(enabledEventIds).size === enabledEventIds.length)
  .refine(({ forcedEventId, ordinaryEvents, enabledEventIds }) =>
    forcedEventId === null || (ordinaryEvents && enabledEventIds.includes(forcedEventId)));
const reset = z.strictObject({ version });

export function adminRoute(operation) {
  const write = operation === "save" || operation === "reset";
  return withSession(async (request) => {
    if (!rate("admin-ip:" + requestAddress(request), 180, 60_000)) return json({ error: "RATE_LIMIT" }, 429);
    if (!request.auth?.user?.id) return json({ error: "SIGN_IN_REQUIRED" }, 401);
    if (write && !originAllowed(request)) return json({ error: "REQUEST_ORIGIN" }, 403);
    try {
      const db = database();
      const adminId = await adminIdentity(request.auth, db);
      if (!adminId) return json({ error: "ADMIN_REQUIRED" }, 403);
      if (!rate("admin:" + operation + ":" + adminId, write ? 20 : 60, 60_000)) return json({ error: "RATE_LIMIT" }, 429);
      if (operation === "history") {
        const changes = await db.gameConfigChange.findMany({ orderBy: { version: "desc" }, take: 50 });
        return json({ changes });
      }
      if (!write) return json({ config: await loadGameConfig(db), events: eventDefinitions });
      const result = (operation === "reset" ? reset : mutation).safeParse(await readSmallJson(request));
      if (!result.success) return json({ error: "INVALID_CONFIG" }, 400);
      const { version, ...updates } = result.data;
      if (updates.enabledEventIds) updates.enabledEventIds.sort((a, b) => a - b);
      const config = await saveGameConfig(db, version, operation === "reset" ? configDefaults() : updates, adminId);
      return config ? json({ config, events: eventDefinitions }) : json({ error: "CONFIG_CONFLICT" }, 409);
    } catch (error) {
      console.error("Admin configuration operation failed", operation, error.code ?? error.name);
      return json({ error: "CONFIG_UNAVAILABLE" }, 503);
    }
  });
}
