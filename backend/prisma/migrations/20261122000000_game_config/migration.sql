CREATE TYPE "AnswerMode" AS ENUM ('TYPE', 'SELECT');

CREATE TABLE "GameConfig" (
    "id" INTEGER NOT NULL DEFAULT 1 CHECK ("id" = 1),
    "answerMode" "AnswerMode" NOT NULL,
    "ordinaryEvents" BOOLEAN NOT NULL,
    "epicEvents" BOOLEAN NOT NULL,
    "enabledEventIds" INTEGER[],
    "forcedEventId" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,
    CONSTRAINT "GameConfig_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "GameConfigChange" (
    "version" INTEGER NOT NULL,
    "previousVersion" INTEGER NOT NULL,
    "adminId" TEXT NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL,
    "changes" JSONB NOT NULL,
    CONSTRAINT "GameConfigChange_pkey" PRIMARY KEY ("version")
);
