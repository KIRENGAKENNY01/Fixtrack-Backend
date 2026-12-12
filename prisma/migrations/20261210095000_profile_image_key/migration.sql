-- The storage key of an uploaded profile photo, so the binary can be served
-- and replaced without guessing a filename.
ALTER TABLE "users" ADD COLUMN "profileImageKey" VARCHAR(512);
