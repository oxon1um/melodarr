-- CreateTable
CREATE TABLE "UserTrackseerrMapping" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "trackseerrUserId" INTEGER NOT NULL,
    "trackseerrUsername" TEXT,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "linkedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UserTrackseerrMapping_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UserTrackseerrMapping_userId_key" ON "UserTrackseerrMapping"("userId");
CREATE UNIQUE INDEX "UserTrackseerrMapping_trackseerrUserId_key" ON "UserTrackseerrMapping"("trackseerrUserId");
CREATE INDEX "UserTrackseerrMapping_trackseerrUserId_idx" ON "UserTrackseerrMapping"("trackseerrUserId");

-- AddForeignKey
ALTER TABLE "UserTrackseerrMapping" ADD CONSTRAINT "UserTrackseerrMapping_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;