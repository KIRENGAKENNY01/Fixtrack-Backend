-- CreateTable
CREATE TABLE "work_order_images" (
    "id" UUID NOT NULL,
    "imageUrl" VARCHAR(2048) NOT NULL,
    "storageKey" VARCHAR(512) NOT NULL,
    "originalFilename" VARCHAR(255) NOT NULL,
    "mimeType" VARCHAR(100) NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "workOrderId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_order_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_request_comments" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_request_comments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "work_order_images_workOrderId_idx" ON "work_order_images"("workOrderId");

-- CreateIndex
CREATE INDEX "maintenance_request_comments_requestId_createdAt_idx" ON "maintenance_request_comments"("requestId", "createdAt");

-- AddForeignKey
ALTER TABLE "work_order_images" ADD CONSTRAINT "work_order_images_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "work_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_request_comments" ADD CONSTRAINT "maintenance_request_comments_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "maintenance_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_request_comments" ADD CONSTRAINT "maintenance_request_comments_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
