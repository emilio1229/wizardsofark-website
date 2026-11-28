ALTER TABLE "HuntClaim"
ADD COLUMN "discordUsername" TEXT,
ADD COLUMN "awaitingDiscordUsername" BOOLEAN NOT NULL DEFAULT false;
