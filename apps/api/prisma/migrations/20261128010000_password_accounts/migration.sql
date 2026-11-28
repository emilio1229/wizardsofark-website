ALTER TABLE "User" ADD COLUMN "loginName" TEXT, ADD COLUMN "passwordHash" TEXT;
CREATE UNIQUE INDEX "User_loginName_key" ON "User"("loginName");
DELETE FROM "AuthSession";

ALTER TABLE "HuntClaim" RENAME COLUMN "discordId" TO "accountId";
ALTER TABLE "HuntClaim" RENAME COLUMN "discordUsername" TO "accountUsername";
ALTER INDEX "HuntClaim_eventId_discordId_key" RENAME TO "HuntClaim_eventId_accountId_key";
UPDATE "HuntClaim" AS claim SET "accountId" = account.id::text FROM "User" AS account
WHERE claim."accountId" = account."discordId";

ALTER TABLE "HuntFailure" RENAME COLUMN "discordId" TO "accountId";
ALTER INDEX "HuntFailure_eventId_discordId_createdAt_idx" RENAME TO "HuntFailure_eventId_accountId_createdAt_idx";
UPDATE "HuntFailure" AS failure SET "accountId" = account.id::text FROM "User" AS account
WHERE failure."accountId" = account."discordId";
