-- CreateEnum
CREATE TYPE "WorkOrderHoldRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- DropIndex
DROP INDEX "work_orders_heldById_idx";

-- CreateTable
CREATE TABLE "work_order_hold_requests" (
    "id" UUID NOT NULL,
    "workOrderId" UUID NOT NULL,
    "requestedById" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "WorkOrderHoldRequestStatus" NOT NULL DEFAULT 'PENDING',
    "decidedById" UUID,
    "decisionNotes" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_order_hold_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "work_order_hold_requests_workOrderId_createdAt_idx" ON "work_order_hold_requests"("workOrderId", "createdAt");

-- CreateIndex
CREATE INDEX "work_order_hold_requests_status_idx" ON "work_order_hold_requests"("status");

-- AddForeignKey
ALTER TABLE "work_order_hold_requests" ADD CONSTRAINT "work_order_hold_requests_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "work_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_hold_requests" ADD CONSTRAINT "work_order_hold_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_hold_requests" ADD CONSTRAINT "work_order_hold_requests_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
