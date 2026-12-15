-- Add the library-manager preference (Lidarr vs Trackseerr).
ALTER TABLE "AppConfig"
  ADD COLUMN "libraryManager" TEXT DEFAULT 'lidarr';