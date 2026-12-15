-- CreateTable
CREATE TABLE "UserTrackseerMapping" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "trackseerUserId" INTEGER NOT NULL,
    "trackseerUsername" TEXT,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "linkedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UserTrackseerMapping_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UserTrackseerMapping_userId_key" ON "UserTrackseerMapping"("userId");
CREATE UNIQUE INDEX "UserTrackseerMapping_trackseerUserId_key" ON "UserTrackseerMapping"("trackseerUserId");
CREATE INDEX "UserTrackseerMapping_trackseerUserId_idx" ON "UserTrackseerMapping"("trackseerUserId");

-- AddForeignKey
ALTER TABLE "UserTrackseerMapping" ADD CONSTRAINT "UserTrackseerMapping_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;