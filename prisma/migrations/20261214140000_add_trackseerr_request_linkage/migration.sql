-- CreateEnum
CREATE TYPE "RequestProvider" AS ENUM ('LIDARR', 'TRACKSEERR');

-- AlterTable
ALTER TABLE "Request" ADD COLUMN "provider" "RequestProvider" NOT NULL DEFAULT 'LIDARR';
ALTER TABLE "Request" ADD COLUMN "trackseerrRequestId" INTEGER;
ALTER TABLE "Request" ADD COLUMN "trackseerrUserId" INTEGER;
ALTER TABLE "Request" ADD COLUMN "trackseerrArtistId" INTEGER;
ALTER TABLE "Request" ADD COLUMN "trackseerrAlbumId" INTEGER;