/**
 * Bootstrap data for local development.
 *
 * Public registration (POST /auth/register) can only create REQUESTER accounts
 * and every /buildings route requires an administrator, so the first privileged
 * account cannot come from the API at all. This script creates it, or repairs
 * an existing account with the same email.
 *
 * The hierarchy it seeds mirrors the application's rules:
 *
 *   ADMIN        → creates buildings and assigns a FACILITY_MANAGER to each
 *   Building     → stores its manager in Building.managerId
 *   FACILITY_MANAGER → assigns requesters and technicians to their buildings
 *                      and assigns that building's requests to technicians
 *
 *   npm run prisma:seed
 *
 * Override with SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD /
 * SEED_DEMO_PASSWORD. Running it again re-asserts roles, buildings, manager
 * assignments and passwords, and ends sessions opened with the previous
 * password.
 */
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { PrismaPg } from '@prisma/adapter-pg';
import { UserRole } from '../src/common/enums/user-role.enum.js';
import { UserStatus } from '../src/common/enums/user-status.enum.js';
import { hashPassword } from '../src/common/utils/password.util.js';
import { PrismaClient } from '../src/generated/prisma/client.js';

const DEFAULT_EMAIL = 'kennykirenga77@gmail.com';
const DEFAULT_PASSWORD = 'Sup3r!Admin#2026';
const DEFAULT_DEMO_PASSWORD = 'Demo!Passw0rd#1';

// Load Neon CLI's repository-root environment first, with Backend/.env as a
// fallback for local development. Existing shell variables keep precedence.
for (const envPath of ['../.env.local', '.env']) {
  if (existsSync(envPath)) {
    loadEnvFile(envPath);
  }
}

const BUILDINGS = [
  {
    code: 'MPL',
    name: 'Maple Tower',
    address: '12 Maple Street',
    managerEmail: 'kennykirenga72@gmail.com',
  },
  {
    code: 'OAK',
    name: 'Oak Annex',
    address: '4 Oak Avenue',
    managerEmail: 'manager.oak@fixtrack.local',
  },
] as const;

const DEMO_USERS = [
  {
    email: 'kennykirenga72@gmail.com',
    firstName: 'Maya',
    lastName: 'Mokoena',
    role: UserRole.FACILITY_MANAGER,
    buildingCode: 'MPL',
  },
  {
    email: 'manager.oak@fixtrack.local',
    firstName: 'Nina',
    lastName: 'Pereira',
    role: UserRole.FACILITY_MANAGER,
    buildingCode: 'OAK',
  },
  {
    email: 'kirengakenny10@gmail.com',
    firstName: 'Thabo',
    lastName: 'Dlamini',
    role: UserRole.TECHNICIAN,
    buildingCode: 'MPL',
  },
  {
    email: 'tech.oak@fixtrack.local',
    firstName: 'Lerato',
    lastName: 'Mbeki',
    role: UserRole.TECHNICIAN,
    buildingCode: 'OAK',
  },
  {
    email: 'kennykirenga70@gmail.com',
    firstName: 'Rudo',
    lastName: 'Chari',
    role: UserRole.REQUESTER,
    buildingCode: 'MPL',
  },
  {
    email: 'requester.oak@fixtrack.local',
    firstName: 'Sipho',
    lastName: 'Ndlovu',
    role: UserRole.REQUESTER,
    buildingCode: 'OAK',
  },
] as const;

async function main(): Promise<void> {
  const connectionString =
    process.env.DIRECT_URL ??
    process.env.DATABASE_URL_UNPOOLED ??
    process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('Set DIRECT_URL or DATABASE_URL in .env before seeding.');
  }

  const superAdminEmail = (
    process.env.SEED_ADMIN_EMAIL ?? DEFAULT_EMAIL
  )
    .trim()
    .toLowerCase();
  const superAdminPassword =
    process.env.SEED_ADMIN_PASSWORD ?? DEFAULT_PASSWORD;
  const demoPassword = process.env.SEED_DEMO_PASSWORD ?? DEFAULT_DEMO_PASSWORD;
  const saltRounds = Number(process.env.BCRYPT_SALT_ROUNDS ?? 12);

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });

  try {
    const passwordHash = await hashPassword(superAdminPassword, saltRounds);
    const existing = await prisma.user.findUnique({
      where: { email: superAdminEmail },
      select: { id: true },
    });

    const data = {
      role: UserRole.ADMIN,
      status: UserStatus.ACTIVE,
      emailVerified: true,
      deletedAt: null,
      password: passwordHash,
    } as const;

    const superAdmin = existing
      ? await prisma.user.update({
          where: { id: existing.id },
          data,
          select: { id: true, email: true, role: true, status: true },
        })
      : await prisma.user.create({
          data: {
            ...data,
            firstName: 'Super',
            lastName: 'Admin',
            email: superAdminEmail,
          },
          select: { id: true, email: true, role: true, status: true },
        });

    // A new password invalidates the sessions opened with the old one, the same
    // way UsersService.updatePassword does.
    if (existing) {
      await prisma.refreshToken.updateMany({
        where: { userId: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    const buildingIds = new Map<string, string>();
    for (const building of BUILDINGS) {
      const seeded = await prisma.building.upsert({
        where: { code: building.code },
        update: { name: building.name, address: building.address },
        create: {
          code: building.code,
          name: building.name,
          address: building.address,
        },
        select: { id: true, code: true },
      });
      buildingIds.set(seeded.code, seeded.id);
    }

    const demoPasswordHash = await hashPassword(demoPassword, saltRounds);
    const userIds = new Map<string, string>();

    for (const user of DEMO_USERS) {
      const buildingId = buildingIds.get(user.buildingCode) ?? null;

      const seeded = await prisma.user.upsert({
        where: { email: user.email },
        update: {
          role: user.role,
          status: UserStatus.ACTIVE,
          emailVerified: true,
          deletedAt: null,
          buildingId,
          password: demoPasswordHash,
        },
        create: {
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          role: user.role,
          status: UserStatus.ACTIVE,
          emailVerified: true,
          buildingId,
          password: demoPasswordHash,
        },
        select: { id: true },
      });

      userIds.set(user.email, seeded.id);
    }

    // The administrator's hierarchy: the manager is stored on the building, so
    // moving a building to another manager is a single column update.
    for (const building of BUILDINGS) {
      const managerId = userIds.get(building.managerEmail);

      if (!managerId) {
        continue;
      }

      await prisma.building.update({
        where: { code: building.code },
        data: { managerId },
      });
    }

    console.log(`${existing ? 'Updated' : 'Created'} administrator account`);
    console.log(`  id:       ${superAdmin.id}`);
    console.log(`  email:    ${superAdmin.email}`);
    console.log(`  password: ${superAdminPassword}`);
    console.log(`  role:     ${superAdmin.role} (${superAdmin.status})`);

    console.log('\nBuildings:');
    for (const building of BUILDINGS) {
      console.log(
        `  ${building.code}  ${building.name}  — manager: ${building.managerEmail}`,
      );
    }

    console.log(`\nDemo accounts (password: ${demoPassword})`);
    for (const user of DEMO_USERS) {
      console.log(
        `  ${user.role.padEnd(16)} ${user.email}  [${user.buildingCode}]`,
      );
    }

    if (!process.env.SEED_ADMIN_PASSWORD) {
      console.log(
        '\nThese are built-in development passwords. Set SEED_ADMIN_PASSWORD and SEED_DEMO_PASSWORD before using this script anywhere else.',
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('Seeding failed:', error);
  process.exitCode = 1;
});
