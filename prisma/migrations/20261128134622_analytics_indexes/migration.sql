-- CreateIndex
CREATE INDEX "maintenance_requests_buildingId_createdAt_idx" ON "maintenance_requests"("buildingId", "createdAt");

-- CreateIndex
CREATE INDEX "work_orders_buildingId_createdAt_idx" ON "work_orders"("buildingId", "createdAt");

-- CreateIndex
CREATE INDEX "work_orders_technicianId_createdAt_idx" ON "work_orders"("technicianId", "createdAt");

-- CreateIndex
CREATE INDEX "work_orders_completedAt_idx" ON "work_orders"("completedAt");
