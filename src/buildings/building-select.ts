import type { Prisma } from '../generated/prisma/client.js';

/**
 * The building shape returned by the API: its own fields plus the facility
 * manager an administrator assigned. Member accounts and requests stay out.
 */
export const buildingSelect = {
  id: true,
  name: true,
  code: true,
  address: true,
  managerId: true,
  manager: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
    },
  },
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.BuildingSelect;

export interface BuildingStats {
  users: number;
  technicians: number;
  managers: number;
  maintenanceRequests: number;
  openMaintenanceRequests: number;
  workOrders: number;
  activeWorkOrders: number;
}

export type BuildingDetails = BuildingDetail & { stats: BuildingStats };

export type BuildingDetail = Prisma.BuildingGetPayload<{
  select: typeof buildingSelect;
}>;
