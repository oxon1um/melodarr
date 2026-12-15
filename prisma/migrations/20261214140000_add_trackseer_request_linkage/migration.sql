-- CreateEnum
CREATE TYPE "RequestProvider" AS ENUM ('LIDARR', 'TRACKSEER');

-- AlterTable
ALTER TABLE "Request" ADD COLUMN "provider" "RequestProvider" NOT NULL DEFAULT 'LIDARR';
ALTER TABLE "Request" ADD COLUMN "trackseerRequestId" INTEGER;
ALTER TABLE "Request" ADD COLUMN "trackseerUserId" INTEGER;
ALTER TABLE "Request" ADD COLUMN "trackseerArtistId" INTEGER;
ALTER TABLE "Request" ADD COLUMN "trackseerAlbumId" INTEGER;