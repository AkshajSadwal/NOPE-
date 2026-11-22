import source from "../backend/game/event-copy.json" with { type: "json" };

export const eventDefinitions = source.events;
export const eventIds = Object.freeze(eventDefinitions.map(({ id }) => id));

export function configDefaults() {
  return {
    answerMode: "TYPE", ordinaryEvents: process.env.ORDINARY_EVENTS !== "0", epicEvents: process.env.EPIC_EVENTS !== "0",
    enabledEventIds: [...eventIds], forcedEventId: null,
  };
}

const singleton = { id: 1 };

export async function loadGameConfig(db) {
  const config = await db.gameConfig.findUnique({ where: singleton });
  if (config) return config;
  await db.gameConfig.createMany({ data: { ...singleton, ...configDefaults(), updatedAt: new Date() }, skipDuplicates: true });
  return db.gameConfig.findUniqueOrThrow({ where: singleton });
}

export async function saveGameConfig(db, version, values, adminId) {
  await loadGameConfig(db);
  return db.$transaction(async (tx) => {
    const previous = await tx.gameConfig.findUniqueOrThrow({ where: singleton });
    if (previous.version !== version) return null;
    const updatedAt = new Date();
    const { count } = await tx.gameConfig.updateMany({ where: { ...singleton, version },
      data: { ...values, version: { increment: 1 }, updatedAt, updatedBy: adminId } });
    if (!count) return null;
    const changes = Object.fromEntries(Object.keys(values)
      .filter((key) => JSON.stringify(previous[key]) !== JSON.stringify(values[key]))
      .map((key) => [key, { before: previous[key], after: values[key] }]));
    await tx.gameConfigChange.create({ data: { version: version + 1, previousVersion: version, adminId, changedAt: updatedAt, changes } });
    return tx.gameConfig.findUniqueOrThrow({ where: singleton });
  });
}
