-- DropIndex
DROP INDEX "HuntClaim_eventId_accountId_key";

-- AlterTable
ALTER TABLE "HuntEvent" ADD COLUMN     "closeOnCodes" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "closeOnWinners" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "maximumClaimsPerPlayer" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "verificationMode" TEXT NOT NULL DEFAULT 'ALL';

-- AlterTable
ALTER TABLE "HuntClaim" ADD COLUMN     "slotId" UUID;

-- CreateTable
CREATE TABLE "HuntCode" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "hash" TEXT,

    CONSTRAINT "HuntCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HuntCode_eventId_hash_key" ON "HuntCode"("eventId", "hash");

-- CreateIndex
CREATE UNIQUE INDEX "HuntClaim_slotId_key" ON "HuntClaim"("slotId");

-- CreateIndex
CREATE INDEX "HuntClaim_eventId_accountId_idx" ON "HuntClaim"("eventId", "accountId");

-- AddForeignKey
ALTER TABLE "HuntCode" ADD CONSTRAINT "HuntCode_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "HuntEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HuntClaim" ADD CONSTRAINT "HuntClaim_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "HuntCode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
