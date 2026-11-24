import { defaultRules, events, rulesSchema, snapshotRules } from "./v2-rules.js";
import { z } from "zod";

export const eventDefinitions = events;
export const eventIds = Object.freeze(eventDefinitions.map(({ id }) => id));
const eventId = z.int().refine((id) => eventIds.includes(id));
export const gameConfigSchema = z.strictObject({ ordinaryEvents: z.boolean(), epicEvents: z.boolean(), rules: rulesSchema,
  enabledEventIds: z.array(eventId).max(eventIds.length), forcedEventId: eventId.nullable(),
}).refine(({ enabledEventIds }) => new Set(enabledEventIds).size === enabledEventIds.length)
  .refine(({ forcedEventId, ordinaryEvents, enabledEventIds, rules }) =>
    forcedEventId === null || (ordinaryEvents && enabledEventIds.includes(forcedEventId) && rules.eventWeights[forcedEventId] > 0));

export function configDefaults() {
  return {
    ordinaryEvents: process.env.ORDINARY_EVENTS !== "0", epicEvents: process.env.EPIC_EVENTS !== "0",
    enabledEventIds: [...eventIds], forcedEventId: null, rules: structuredClone(defaultRules),
  };
}

const singleton = { id: 1 };

function effectiveConfig(config) {
  const { rules, ordinaryEvents, epicEvents, enabledEventIds, forcedEventId } = config;
  const values = gameConfigSchema.parse({ ordinaryEvents, epicEvents, enabledEventIds, forcedEventId,
    rules: rules && Object.keys(rules).length ? rules : defaultRules });
  return { ...config, ...values, rules: snapshotRules(values.rules) };
}

export async function loadGameConfig(db) {
  const config = await db.gameConfig.findUnique({ where: singleton });
  if (config) return effectiveConfig(config);
  await db.gameConfig.createMany({ data: { ...singleton, ...configDefaults(), updatedAt: new Date() }, skipDuplicates: true });
  return effectiveConfig(await db.gameConfig.findUniqueOrThrow({ where: singleton }));
}

export async function saveGameConfig(db, version, values, adminId) {
  await loadGameConfig(db);
  return db.$transaction(async (tx) => {
    const previous = effectiveConfig(await tx.gameConfig.findUniqueOrThrow({ where: singleton }));
    if (previous.version !== version) return null;
    const updatedAt = new Date();
    const { count } = await tx.gameConfig.updateMany({ where: { ...singleton, version },
      data: { ...values, version: { increment: 1 }, updatedAt, updatedBy: adminId } });
    if (!count) return null;
    const changes = Object.fromEntries(Object.keys(values)
      .filter((key) => JSON.stringify(previous[key]) !== JSON.stringify(values[key]))
      .map((key) => [key, { before: previous[key], after: values[key] }]));
    await tx.gameConfigChange.create({ data: { version: version + 1, previousVersion: version, adminId, changedAt: updatedAt, changes } });
    return effectiveConfig(await tx.gameConfig.findUniqueOrThrow({ where: singleton }));
  });
}
