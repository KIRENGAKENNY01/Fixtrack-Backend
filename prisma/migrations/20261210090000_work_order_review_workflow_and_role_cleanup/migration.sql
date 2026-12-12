-- Work order review workflow, and removal of the SUPER_ADMIN role.
--
-- Existing SUPER_ADMIN accounts become ADMIN before the value disappears, so
-- no row is left with a role the enum no longer has.

-- 1. SUPER_ADMIN -> ADMIN everywhere it is stored.
UPDATE "users" SET "role" = 'ADMIN' WHERE "role" = 'SUPER_ADMIN';

-- The audit table is append-only by trigger. This one rewrite is part of the
-- migration, so the trigger is lifted only for these statements.
ALTER TABLE "activity_logs" DISABLE TRIGGER "activity_logs_append_only";
UPDATE "activity_logs" SET "actorRole" = 'ADMIN' WHERE "actorRole" = 'SUPER_ADMIN';
ALTER TABLE "activity_logs" ENABLE TRIGGER "activity_logs_append_only";

ALTER TYPE "UserRole" RENAME TO "UserRole_old";
CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'FACILITY_MANAGER', 'TECHNICIAN', 'REQUESTER');
ALTER TABLE "users" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "users"
  ALTER COLUMN "role" TYPE "UserRole" USING ("role"::text::"UserRole");
ALTER TABLE "users" ALTER COLUMN "role" SET DEFAULT 'REQUESTER';
ALTER TABLE "activity_logs" DISABLE TRIGGER "activity_logs_append_only";
ALTER TABLE "activity_logs"
  ALTER COLUMN "actorRole" TYPE "UserRole" USING ("actorRole"::text::"UserRole");
ALTER TABLE "activity_logs" ENABLE TRIGGER "activity_logs_append_only";
DROP TYPE "UserRole_old";

-- 2. Work order lifecycle: ACCEPTED is folded into IN_PROGRESS and the review
--    state is added.
ALTER TYPE "WorkOrderStatus" RENAME TO "WorkOrderStatus_old";
CREATE TYPE "WorkOrderStatus" AS ENUM (
  'PENDING',
  'ASSIGNED',
  'IN_PROGRESS',
  'ON_HOLD',
  'WAITING_FOR_REVIEW',
  'COMPLETED',
  'CANCELLED'
);
ALTER TABLE "work_orders" ALTER COLUMN "status" DROP DEFAULT;
UPDATE "work_orders" SET "status" = 'IN_PROGRESS' WHERE "status" = 'ACCEPTED';
ALTER TABLE "work_orders"
  ALTER COLUMN "status" TYPE "WorkOrderStatus" USING ("status"::text::"WorkOrderStatus");
ALTER TABLE "work_orders" ALTER COLUMN "status" SET DEFAULT 'PENDING';
DROP TYPE "WorkOrderStatus_old";

-- 3. New columns on the work order.
ALTER TABLE "work_orders"
  ADD COLUMN "heldById" UUID,
  ADD COLUMN "heldAt" TIMESTAMPTZ(3),
  ADD COLUMN "resumeStatus" "WorkOrderStatus",
  ADD COLUMN "reviewNotes" TEXT,
  ADD COLUMN "reviewedAt" TIMESTAMPTZ(3);

ALTER TABLE "work_orders"
  ADD CONSTRAINT "work_orders_heldById_fkey"
  FOREIGN KEY ("heldById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "work_orders_heldById_idx" ON "work_orders"("heldById");

-- 4. Submission and review history.
CREATE TYPE "WorkOrderReviewDecision" AS ENUM ('APPROVED', 'CHANGES_REQUESTED');

CREATE TABLE "work_order_submissions" (
  "id" UUID NOT NULL,
  "workOrderId" UUID NOT NULL,
  "authorId" UUID NOT NULL,
  "title" VARCHAR(150) NOT NULL,
  "description" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "work_order_submissions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "work_order_submissions_workOrderId_createdAt_idx"
  ON "work_order_submissions"("workOrderId", "createdAt");

ALTER TABLE "work_order_submissions"
  ADD CONSTRAINT "work_order_submissions_workOrderId_fkey"
  FOREIGN KEY ("workOrderId") REFERENCES "work_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "work_order_submissions"
  ADD CONSTRAINT "work_order_submissions_authorId_fkey"
  FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "work_order_submission_images" (
  "id" UUID NOT NULL,
  "submissionId" UUID NOT NULL,
  "imageUrl" VARCHAR(2048) NOT NULL,
  "storageKey" VARCHAR(512) NOT NULL,
  "originalFilename" VARCHAR(255) NOT NULL,
  "mimeType" VARCHAR(100) NOT NULL,
  "fileSize" INTEGER NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "work_order_submission_images_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "work_order_submission_images_submissionId_idx"
  ON "work_order_submission_images"("submissionId");

ALTER TABLE "work_order_submission_images"
  ADD CONSTRAINT "work_order_submission_images_submissionId_fkey"
  FOREIGN KEY ("submissionId") REFERENCES "work_order_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "work_order_reviews" (
  "id" UUID NOT NULL,
  "workOrderId" UUID NOT NULL,
  "submissionId" UUID NOT NULL,
  "reviewerId" UUID NOT NULL,
  "decision" "WorkOrderReviewDecision" NOT NULL,
  "notes" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "work_order_reviews_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "work_order_reviews_workOrderId_createdAt_idx"
  ON "work_order_reviews"("workOrderId", "createdAt");

ALTER TABLE "work_order_reviews"
  ADD CONSTRAINT "work_order_reviews_workOrderId_fkey"
  FOREIGN KEY ("workOrderId") REFERENCES "work_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "work_order_reviews"
  ADD CONSTRAINT "work_order_reviews_submissionId_fkey"
  FOREIGN KEY ("submissionId") REFERENCES "work_order_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "work_order_reviews"
  ADD CONSTRAINT "work_order_reviews_reviewerId_fkey"
  FOREIGN KEY ("reviewerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 5. Notification and audit vocabulary.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'WORK_ORDER_RESUMED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'WORK_ORDER_SUBMITTED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'WORK_ORDER_CHANGES_REQUESTED';

ALTER TYPE "ActivityAction" ADD VALUE IF NOT EXISTS 'WORK_ORDER_SUBMITTED';
ALTER TYPE "ActivityAction" ADD VALUE IF NOT EXISTS 'WORK_ORDER_REVIEW_APPROVED';
ALTER TYPE "ActivityAction" ADD VALUE IF NOT EXISTS 'WORK_ORDER_CHANGES_REQUESTED';
