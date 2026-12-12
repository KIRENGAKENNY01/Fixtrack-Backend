-- Preserve the seeded users and all foreign-key relationships while replacing
-- the four primary account email addresses. Password hashes and user IDs stay
-- unchanged. A unique-email collision intentionally fails the migration so it
-- can be resolved before deployment rather than silently merging accounts.
UPDATE "users"
SET "email" = 'kennykirenga72@gmail.com', "updatedAt" = CURRENT_TIMESTAMP
WHERE "email" = 'manager@fixtrack.local';

UPDATE "users"
SET "email" = 'kennykirenga77@gmail.com', "updatedAt" = CURRENT_TIMESTAMP
WHERE "email" = 'superadmin@fixtrack.local';

UPDATE "users"
SET "email" = 'kirengakenny10@gmail.com', "updatedAt" = CURRENT_TIMESTAMP
WHERE "email" = 'tech@fixtrack.local';

UPDATE "users"
SET "email" = 'kennykirenga70@gmail.com', "updatedAt" = CURRENT_TIMESTAMP
WHERE "email" = 'requester@fixtrack.local';
