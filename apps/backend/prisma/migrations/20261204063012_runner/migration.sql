-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Experiment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "suiteId" TEXT NOT NULL,
    "trialsPerTask" INTEGER NOT NULL DEFAULT 3,
    "profileScope" TEXT NOT NULL DEFAULT 'trial',
    "judgeProvider" TEXT,
    "judgeModel" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Experiment_suiteId_fkey" FOREIGN KEY ("suiteId") REFERENCES "TaskSuite" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Experiment" ("createdAt", "description", "id", "judgeModel", "judgeProvider", "name", "suiteId", "trialsPerTask") SELECT "createdAt", "description", "id", "judgeModel", "judgeProvider", "name", "suiteId", "trialsPerTask" FROM "Experiment";
DROP TABLE "Experiment";
ALTER TABLE "new_Experiment" RENAME TO "Experiment";
CREATE TABLE "new_Task" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "suiteId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "fixtures" JSONB NOT NULL,
    "scorers" JSONB NOT NULL,
    "tags" JSONB NOT NULL,
    "timeoutSec" INTEGER NOT NULL DEFAULT 120,
    "position" INTEGER NOT NULL DEFAULT 0,
    "sourceHash" TEXT NOT NULL,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Task_suiteId_fkey" FOREIGN KEY ("suiteId") REFERENCES "TaskSuite" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Task" ("archived", "createdAt", "fixtures", "id", "name", "prompt", "scorers", "slug", "sourceHash", "suiteId", "tags", "timeoutSec", "updatedAt") SELECT "archived", "createdAt", "fixtures", "id", "name", "prompt", "scorers", "slug", "sourceHash", "suiteId", "tags", "timeoutSec", "updatedAt" FROM "Task";
DROP TABLE "Task";
ALTER TABLE "new_Task" RENAME TO "Task";
CREATE UNIQUE INDEX "Task_suiteId_slug_key" ON "Task"("suiteId", "slug");
CREATE TABLE "new_Trial" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "runId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "agentConfigId" TEXT NOT NULL,
    "repetition" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "finalText" TEXT,
    "exitCode" INTEGER,
    "error" TEXT,
    "sessionId" TEXT,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheWriteTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" REAL,
    "judgeCostUsd" REAL NOT NULL DEFAULT 0,
    "durationMs" INTEGER,
    "passed" BOOLEAN,
    "score" REAL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" DATETIME,
    "finishedAt" DATETIME,
    CONSTRAINT "Trial_runId_fkey" FOREIGN KEY ("runId") REFERENCES "Run" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Trial_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Trial_agentConfigId_fkey" FOREIGN KEY ("agentConfigId") REFERENCES "AgentConfig" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Trial" ("agentConfigId", "cacheReadTokens", "cacheWriteTokens", "costUsd", "createdAt", "durationMs", "error", "exitCode", "finalText", "finishedAt", "id", "inputTokens", "outputTokens", "passed", "repetition", "runId", "score", "sessionId", "startedAt", "status", "taskId") SELECT "agentConfigId", "cacheReadTokens", "cacheWriteTokens", "costUsd", "createdAt", "durationMs", "error", "exitCode", "finalText", "finishedAt", "id", "inputTokens", "outputTokens", "passed", "repetition", "runId", "score", "sessionId", "startedAt", "status", "taskId" FROM "Trial";
DROP TABLE "Trial";
ALTER TABLE "new_Trial" RENAME TO "Trial";
CREATE INDEX "Trial_runId_status_idx" ON "Trial"("runId", "status");
CREATE UNIQUE INDEX "Trial_runId_taskId_agentConfigId_repetition_key" ON "Trial"("runId", "taskId", "agentConfigId", "repetition");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
