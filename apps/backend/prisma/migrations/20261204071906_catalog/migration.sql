-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Experiment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "slug" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "suiteId" TEXT NOT NULL,
    "trialsPerTask" INTEGER NOT NULL DEFAULT 3,
    "profileScope" TEXT NOT NULL DEFAULT 'trial',
    "judgeProvider" TEXT,
    "judgeModel" TEXT,
    "sourceHash" TEXT,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Experiment_suiteId_fkey" FOREIGN KEY ("suiteId") REFERENCES "TaskSuite" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Experiment" ("createdAt", "description", "id", "judgeModel", "judgeProvider", "name", "profileScope", "suiteId", "trialsPerTask") SELECT "createdAt", "description", "id", "judgeModel", "judgeProvider", "name", "profileScope", "suiteId", "trialsPerTask" FROM "Experiment";
DROP TABLE "Experiment";
ALTER TABLE "new_Experiment" RENAME TO "Experiment";
CREATE UNIQUE INDEX "Experiment_slug_key" ON "Experiment"("slug");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
