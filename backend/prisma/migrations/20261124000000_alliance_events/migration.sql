BEGIN;

ALTER TABLE "GameConfig" ADD COLUMN IF NOT EXISTS "eventCatalogVersion" INTEGER NOT NULL DEFAULT 1;

WITH previous AS (
    SELECT "id", "version", COALESCE("enabledEventIds", ARRAY[]::INTEGER[]) AS "enabled"
    FROM "GameConfig"
    WHERE "eventCatalogVersion" = 1
    FOR UPDATE
), upgraded AS (
    UPDATE "GameConfig" AS config
    SET "enabledEventIds" = previous."enabled" || ARRAY(
            SELECT event_id FROM unnest(ARRAY[23, 24]) AS added(event_id)
            WHERE event_id <> ALL(previous."enabled")
        ),
        "eventCatalogVersion" = 2,
        "version" = config."version" + 1,
        "updatedAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
    FROM previous
    WHERE config."id" = previous."id"
    RETURNING config."version", previous."version" AS "previousVersion", config."updatedAt",
        previous."enabled" AS "before", config."enabledEventIds" AS "after"
)
INSERT INTO "GameConfigChange" ("version", "previousVersion", "adminId", "changedAt", "changes")
SELECT "version", "previousVersion", 'system:event-catalog', "updatedAt",
    jsonb_build_object('enabledEventIds', jsonb_build_object('before', "before", 'after', "after"))
FROM upgraded;

ALTER TABLE "GameConfig" ALTER COLUMN "eventCatalogVersion" SET DEFAULT 2;

COMMIT;
