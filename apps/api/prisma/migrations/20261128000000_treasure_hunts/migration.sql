-- CreateEnum
CREATE TYPE "HuntStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'ACTIVE', 'CLOSED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "HuntClaimStatus" AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED', 'REWARDED');

-- CreateTable
CREATE TABLE "HuntEvent" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "chapter" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "riddle" TEXT NOT NULL,
    "rules" TEXT[],
    "verificationHash" TEXT,
    "reward" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "status" "HuntStatus" NOT NULL DEFAULT 'DRAFT',
    "maximumWinners" INTEGER NOT NULL,
    "ticketUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HuntEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HuntClaim" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "discordId" TEXT NOT NULL,
    "discordUsername" TEXT,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "HuntClaimStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "ticketReference" TEXT,
    "ticketSubmittedAt" TIMESTAMP(3),
    "characterName" TEXT,
    "tribeName" TEXT,
    "adminNotes" TEXT,
    "reviewerId" UUID,
    "reviewedAt" TIMESTAMP(3),
    "rewardedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HuntClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HuntFailure" (
    "id" BIGSERIAL NOT NULL,
    "eventId" UUID NOT NULL,
    "discordId" TEXT NOT NULL,
    "ipHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HuntFailure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HuntAudit" (
    "id" BIGSERIAL NOT NULL,
    "eventId" UUID NOT NULL,
    "claimId" UUID,
    "actorId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HuntAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HuntEvent_slug_key" ON "HuntEvent"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "HuntClaim_code_key" ON "HuntClaim"("code");

-- CreateIndex
CREATE INDEX "HuntClaim_eventId_status_ticketSubmittedAt_idx" ON "HuntClaim"("eventId", "status", "ticketSubmittedAt");

-- CreateIndex
CREATE INDEX "HuntClaim_eventId_verifiedAt_idx" ON "HuntClaim"("eventId", "verifiedAt");

-- CreateIndex
CREATE UNIQUE INDEX "HuntClaim_eventId_discordId_key" ON "HuntClaim"("eventId", "discordId");

-- CreateIndex
CREATE INDEX "HuntFailure_eventId_discordId_createdAt_idx" ON "HuntFailure"("eventId", "discordId", "createdAt");

-- CreateIndex
CREATE INDEX "HuntFailure_eventId_ipHash_createdAt_idx" ON "HuntFailure"("eventId", "ipHash", "createdAt");

-- CreateIndex
CREATE INDEX "HuntFailure_eventId_createdAt_idx" ON "HuntFailure"("eventId", "createdAt");

-- CreateIndex
CREATE INDEX "HuntAudit_eventId_createdAt_idx" ON "HuntAudit"("eventId", "createdAt");

-- CreateIndex
CREATE INDEX "HuntAudit_claimId_createdAt_idx" ON "HuntAudit"("claimId", "createdAt");

-- AddForeignKey
ALTER TABLE "HuntClaim" ADD CONSTRAINT "HuntClaim_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "HuntEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HuntFailure" ADD CONSTRAINT "HuntFailure_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "HuntEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HuntAudit" ADD CONSTRAINT "HuntAudit_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "HuntEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HuntAudit" ADD CONSTRAINT "HuntAudit_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "HuntClaim"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


INSERT INTO "HuntEvent" (
    "id", "slug", "title", "chapter", "description", "riddle", "rules", "reward",
    "maximumWinners", "updatedAt"
) VALUES (
    'e2543e11-7531-4777-a20d-42ef55b666ca', 'lost-familiar', 'The Lost Familiar',
    'Chapter I — The Forgotten Witnesses',
    $$Three mysterious witnesses guard the path to a forgotten familiar. Hidden throughout the realms of Wizards of Ark, they hold secrets waiting to be discovered.

Discover all four sacred codes and return here to unlock your claim.$$,
    $$I rest within a kingdom without a king,
Where fortunes sleep and no bells ring.

The world above has long forgotten,
What lies beneath, untouched and rotten.

Neither the rain nor the heavens find me,
Yet the restless may pass beside me.

Seek the smallest keeper of forgotten wealth,
For only silence can reveal what silence felt.$$,
    ARRAY[
      'Solo and team participation is permitted.',
      'Creature scanners and tracking tools are prohibited.',
      'Do not damage or interfere with event displays.',
      'Do not publicly share locations, clues or verification codes.',
      'Capture screenshot evidence of all four discoveries.',
      'All claims must be verified by the Wizard Council.'
    ],
    '', 1, CURRENT_TIMESTAMP
);
