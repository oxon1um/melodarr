-- Add the Trackseerr backend configuration columns to AppConfig.
-- These columns already exist on databases migrated during the spelling
-- rename (applied manually); IF NOT EXISTS keeps this a no-op there while
-- fresh databases (CI) get them, so schema and migrations agree.
ALTER TABLE "AppConfig"
  ADD COLUMN IF NOT EXISTS "trackseerrUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "feedTokenEncrypted" TEXT;
