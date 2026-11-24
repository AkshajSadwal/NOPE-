BEGIN;

ALTER TABLE "GameConfig" ADD COLUMN "rules" JSONB NOT NULL DEFAULT '{}'::JSONB;

WITH previous AS (
    SELECT "id", "version", "enabledEventIds", "forcedEventId" FROM "GameConfig"
    WHERE "eventCatalogVersion" < 3 FOR UPDATE
), upgraded AS (
    UPDATE "GameConfig" AS config
    SET "enabledEventIds" = ARRAY(
        SELECT DISTINCT event_id FROM unnest(COALESCE(previous."enabledEventIds", ARRAY[]::INT[]) ||
            ARRAY[25,26,28,30,33,34,37]) AS event_id
        WHERE event_id = ANY(ARRAY[1,2,3,4,5,6,7,8,10,11,14,16,17,19,20,22,23,25,26,28,30,33,34,37])
        ORDER BY event_id),
        "forcedEventId" = CASE WHEN previous."forcedEventId" IN (9,12,13,15,18,21,24) THEN NULL ELSE previous."forcedEventId" END,
        "eventCatalogVersion" = 3,
        "version" = config."version" + 1,
        "updatedAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
    FROM previous WHERE config."id" = previous."id"
    RETURNING config."version", previous."version" AS "oldVersion", config."updatedAt",
        previous."enabledEventIds" AS "oldEvents", config."enabledEventIds" AS "newEvents",
        previous."forcedEventId" AS "oldForced", config."forcedEventId" AS "newForced"
)
INSERT INTO "GameConfigChange" ("version", "previousVersion", "adminId", "changedAt", "changes")
SELECT "version", "oldVersion", 'system:nope-v2', "updatedAt", jsonb_build_object(
    'eventCatalogVersion', jsonb_build_object('before', 2, 'after', 3),
    'enabledEventIds', jsonb_build_object('before', "oldEvents", 'after', "newEvents"),
    'forcedEventId', jsonb_build_object('before', "oldForced", 'after', "newForced"))
FROM upgraded;

ALTER TABLE "GameConfig" ALTER COLUMN "eventCatalogVersion" SET DEFAULT 3;
ALTER TABLE "GameConfig" DROP COLUMN "answerMode";
DROP TYPE "AnswerMode";

COMMIT;
