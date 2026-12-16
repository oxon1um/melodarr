-- Trackseerr request linkage ids are UUID strings against the real API
-- (RequestRecord.id, album/artist ids), but the columns were created as Int.
ALTER TABLE "Request" ALTER COLUMN "trackseerrRequestId" TYPE TEXT USING "trackseerrRequestId"::text;
ALTER TABLE "Request" ALTER COLUMN "trackseerrArtistId" TYPE TEXT USING "trackseerrArtistId"::text;
ALTER TABLE "Request" ALTER COLUMN "trackseerrAlbumId" TYPE TEXT USING "trackseerrAlbumId"::text;