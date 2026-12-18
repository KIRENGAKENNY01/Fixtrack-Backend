
-- =========================================================
-- FIXTRACK: ACTIVITY LOGS TABLE
-- Append-only with controlled hard deletion
-- =========================================================

-- 1. Create ActivityAction enum
CREATE TYPE "ActivityAction" AS ENUM (
    'USER_CREATED',
    'USER_UPDATED',
    'USER_DEACTIVATED',
    'USER_REACTIVATED',
    'USER_ROLE_CHANGED',
    'USER_BUILDING_ASSIGNED',
    'TECHNICIAN_CREATED',
    'BUILDING_CREATED',
    'BUILDING_MANAGER_ASSIGNED',
    'BUILDING_MANAGER_REASSIGNED',
    'MAINTENANCE_REQUEST_CREATED',
    'MAINTENANCE_REQUEST_UPDATED',
    'MAINTENANCE_REQUEST_APPROVED',
    'MAINTENANCE_REQUEST_REJECTED',
    'MAINTENANCE_REQUEST_ASSIGNED',
    'MAINTENANCE_REQUEST_STATUS_CHANGED',
    'MAINTENANCE_REQUEST_RESOLVED',
    'MAINTENANCE_REQUEST_CLOSED',
    'WORK_ORDER_CREATED',
    'WORK_ORDER_UPDATED',
    'WORK_ORDER_TECHNICIAN_ASSIGNED',
    'WORK_ORDER_TECHNICIAN_REASSIGNED',
    'WORK_ORDER_ACCEPTED',
    'WORK_ORDER_STARTED',
    'WORK_ORDER_ON_HOLD',
    'WORK_ORDER_RESUMED',
    'WORK_ORDER_COMPLETED',
    'WORK_ORDER_CANCELLED',
    'WORK_ORDER_DEADLINE_CHANGED',
    'AUTH_REGISTERED',
    'AUTH_LOGIN_SUCCEEDED',
    'AUTH_LOGIN_FAILED',
    'AUTH_LOGOUT',
    'AUTH_PASSWORD_CHANGED'
);

-- 2. Create ActivityEntityType enum
CREATE TYPE "ActivityEntityType" AS ENUM (
    'USER',
    'BUILDING',
    'MAINTENANCE_REQUEST',
    'WORK_ORDER'
);

-- 3. Create activity_logs table
CREATE TABLE "activity_logs" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "actorEmail" VARCHAR(255),
    "actorName" VARCHAR(200),
    "actorRole" "UserRole",
    "action" "ActivityAction" NOT NULL,
    "entityType" "ActivityEntityType" NOT NULL,
    "entityId" UUID,
    "buildingId" UUID,
    "description" VARCHAR(500) NOT NULL,
    "previousValues" JSONB,
    "newValues" JSONB,
    "metadata" JSONB,
    "ipAddress" VARCHAR(45),
    "userAgent" VARCHAR(512),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activity_logs_pkey" PRIMARY KEY ("id")
);

-- 4. Create indexes
CREATE INDEX "activity_logs_createdAt_idx"
ON "activity_logs"("createdAt");

CREATE INDEX "activity_logs_actorId_createdAt_idx"
ON "activity_logs"("actorId", "createdAt");

CREATE INDEX "activity_logs_buildingId_createdAt_idx"
ON "activity_logs"("buildingId", "createdAt");

CREATE INDEX "activity_logs_action_createdAt_idx"
ON "activity_logs"("action", "createdAt");

CREATE INDEX "activity_logs_entityType_entityId_createdAt_idx"
ON "activity_logs"("entityType", "entityId", "createdAt");

-- 5. Add foreign keys
ALTER TABLE "activity_logs"
ADD CONSTRAINT "activity_logs_actorId_fkey"
FOREIGN KEY ("actorId")
REFERENCES "users"("id")
ON DELETE SET NULL
ON UPDATE CASCADE;

ALTER TABLE "activity_logs"
ADD CONSTRAINT "activity_logs_buildingId_fkey"
FOREIGN KEY ("buildingId")
REFERENCES "buildings"("id")
ON DELETE SET NULL
ON UPDATE CASCADE;

-- =========================================================
-- 6. APPEND-ONLY PROTECTION
-- Prevent UPDATE but allow DELETE
-- =========================================================

-- Create function to prevent modifications
CREATE OR REPLACE FUNCTION "prevent_activity_log_mutation"()
RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION
        'activity_logs is append-only: % is not permitted',
        TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

-- Remove existing trigger if it exists
DROP TRIGGER IF EXISTS "activity_logs_append_only"
ON "activity_logs";

-- Recreate trigger to block UPDATE only
CREATE TRIGGER "activity_logs_append_only"
BEFORE UPDATE ON "activity_logs"
FOR EACH ROW
EXECUTE FUNCTION "prevent_activity_log_mutation"();

-- =========================================================
-- END OF MIGRATION
-- =========================================================
