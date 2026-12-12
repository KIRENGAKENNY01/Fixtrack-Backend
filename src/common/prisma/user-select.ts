import type { Prisma } from '../../generated/prisma/client.js';

/**
 * The only user fields that may leave the API. Password hashes and the
 * soft-delete marker are deliberately absent, so a query using this constant
 * cannot leak them.
 */
export const publicUserSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  phoneNumber: true,
  role: true,
  status: true,
  buildingId: true,
  profileImage: true,
  emailVerified: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

export type PublicUser = Prisma.UserGetPayload<{ select: typeof publicUserSelect }>;

/** Drops secrets from a full user row (auth flows read the password hash). */
export function toPublicUser(user: Prisma.UserModel): PublicUser {
  const { password: _password, deletedAt: _deletedAt, ...publicUser } = user;
  return publicUser;
}
