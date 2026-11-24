import { z } from "zod";
import { configDefaults, eventDefinitions, gameConfigSchema, loadGameConfig, saveGameConfig } from "../../shared/game-config.js";
import { database } from "../../shared/db.js";
import { withSession } from "./auth.js";
import { json, originAllowed, rate, readSmallJson, requestAddress } from "./http.js";
import { adminIdentity } from "./admin-identity.js";
import { abilities, quests, questGroups } from "../../shared/v2-rules.js";
import { loadCatalog } from "../../backend/game/categories.js";
import { LIMIT } from "../../backend/game/settings.js";

const version = z.int().min(1).max(2_147_483_646);
const mutation = gameConfigSchema.safeExtend({ version });
const reset = z.strictObject({ version });
const metadata = { events: eventDefinitions, abilities, quests, questGroups };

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
      if (!write) return json({ config: await loadGameConfig(db), ...metadata });
      const result = (operation === "reset" ? reset : mutation).safeParse(await readSmallJson(request, 24_576));
      if (!result.success) return json({ error: "INVALID_CONFIG" }, 400);
      const { version, ...updates } = result.data;
      if (updates.enabledEventIds) updates.enabledEventIds.sort((a, b) => a - b);
      const values = operation === "reset" ? configDefaults() : updates;
      if (process.env.NUMERIC_FALLBACK === "0" && !loadCatalog({ numericFallback: false })
        .eligible({ min: values.rules.ai.minOptions, max: LIMIT }, new Set()).length) return json({ error: "INVALID_CONFIG" }, 400);
      const config = await saveGameConfig(db, version, values, adminId);
      return config ? json({ config, ...metadata }) : json({ error: "CONFIG_CONFLICT" }, 409);
    } catch (error) {
      console.error("Admin configuration operation failed", operation, error.code ?? error.name);
      return json({ error: "CONFIG_UNAVAILABLE" }, 503);
    }
  });
}
