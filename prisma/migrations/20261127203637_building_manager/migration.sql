-- AlterTable
ALTER TABLE "buildings" ADD COLUMN     "managerId" UUID;

-- CreateIndex
CREATE INDEX "buildings_managerId_idx" ON "buildings"("managerId");

-- AddForeignKey
ALTER TABLE "buildings" ADD CONSTRAINT "buildings_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
