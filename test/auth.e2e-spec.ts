import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/common/configure-app.js';
import { UserRole } from '../src/common/enums/user-role.enum.js';
import { UserStatus } from '../src/common/enums/user-status.enum.js';
import { hashPassword } from '../src/common/utils/password.util.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const SUPER_ADMIN_EMAIL = 'root@fixtrack.test';
const SUPER_ADMIN_PASSWORD = 'Sup3r!AdminPass';

const registration = {
  firstName: 'Amara',
  lastName: 'Nkosi',
  email: 'amara.e2e@fixtrack.test',
  password: 'Str0ng!Passw0rd',
  phoneNumber: '+27821234567',
};

describe('Authentication & user management (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let jwtService: JwtService;
  let superAdmin: { id: string; email: string; role: UserRole };
  let superAdminToken: string;

  const http = () => request(app.getHttpServer());

  const createAccessToken = (user: { id: string; email: string; role: UserRole }) =>
    jwtService.signAsync({ sub: user.id, email: user.email, role: user.role });

  const registerUser = async () => {
    const response = await http()
      .post('/auth/register')
      .send(registration)
      .expect(201);
    return response.body as { id: string; email: string; role: UserRole };
  };

  const loginUser = async (password = registration.password) => {
    const response = await http()
      .post('/auth/login')
      .send({ email: registration.email, password })
      .expect(200);
    return response.body as {
      accessToken: string;
      refreshToken: string;
      user: { id: string; email: string };
    };
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    jwtService = app.get(JwtService);

    await prisma.refreshToken.deleteMany();
    await prisma.user.deleteMany();

    superAdmin = await prisma.user.create({
      data: {
        firstName: 'Root',
        lastName: 'Admin',
        email: SUPER_ADMIN_EMAIL,
        password: await hashPassword(SUPER_ADMIN_PASSWORD, 4),
        role: UserRole.ADMIN,
        status: UserStatus.ACTIVE,
      },
      select: { id: true, email: true, role: true },
    });
    superAdminToken = await createAccessToken(superAdmin);
  });

  afterEach(async () => {
    await prisma.refreshToken.deleteMany();
    await prisma.user.deleteMany({ where: { email: { not: SUPER_ADMIN_EMAIL } } });
  });

  afterAll(async () => {
    await app.close();
  });

  it('registers a REQUESTER account and never returns the password', async () => {
    const response = await http()
      .post('/auth/register')
      .send(registration)
      .expect(201);

    expect(response.body).toMatchObject({
      email: registration.email,
      role: UserRole.REQUESTER,
      status: UserStatus.ACTIVE,
      emailVerified: false,
    });
    expect(response.body).not.toHaveProperty('password');
    expect(response.body).not.toHaveProperty('deletedAt');

    const stored = await prisma.user.findUnique({
      where: { email: registration.email },
    });
    expect(stored?.password).not.toBe(registration.password);
    expect(stored?.password.startsWith('$2')).toBe(true);
  });

  it('rejects a duplicate email', async () => {
    await registerUser();

    const response = await http()
      .post('/auth/register')
      .send(registration)
      .expect(409);

    expect(response.body.message).toMatch(/already exists/i);
  });

  it('rejects an attempt to choose a privileged role at registration', async () => {
    await http()
      .post('/auth/register')
      .send({ ...registration, role: UserRole.ADMIN })
      .expect(400);
  });

  it('rejects a weak password', async () => {
    await http()
      .post('/auth/register')
      .send({ ...registration, password: 'weakpassword' })
      .expect(400);
  });

  it('logs in with the registered credentials and rejects wrong passwords', async () => {
    await registerUser();

    const tokens = await loginUser();
    expect(tokens.accessToken).toEqual(expect.any(String));
    expect(tokens.refreshToken).toEqual(expect.any(String));
    expect(tokens.user).not.toHaveProperty('password');

    await http()
      .post('/auth/login')
      .send({ email: registration.email, password: 'Wr0ng!Passw0rd' })
      .expect(401);

    await http()
      .post('/auth/login')
      .send({ email: 'nobody@fixtrack.test', password: registration.password })
      .expect(401);
  });

  it('returns the authenticated profile from /auth/me', async () => {
    await registerUser();
    const tokens = await loginUser();

    const response = await http()
      .get('/auth/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .expect(200);

    expect(response.body.email).toBe(registration.email);
    expect(response.body).not.toHaveProperty('password');
  });

  it('rejects protected requests without, with an invalid, or with an expired token', async () => {
    await http().get('/users').expect(401);

    await http()
      .get('/users')
      .set('Authorization', 'Bearer not-a-jwt')
      .expect(401);

    const expired = await jwtService.signAsync(
      { sub: superAdmin.id, email: superAdmin.email, role: superAdmin.role },
      { expiresIn: '-1s' },
    );
    await http()
      .get('/auth/me')
      .set('Authorization', `Bearer ${expired}`)
      .expect(401);
  });

  it('rotates refresh tokens and rejects replay by revoking the family', async () => {
    await registerUser();
    const first = await loginUser();

    const refreshed = await http()
      .post('/auth/refresh')
      .send({ refreshToken: first.refreshToken })
      .expect(200);
    expect(refreshed.body.refreshToken).not.toBe(first.refreshToken);

    await http()
      .post('/auth/refresh')
      .send({ refreshToken: first.refreshToken })
      .expect(401);

    // Replaying the spent token revoked the replacement as well.
    await http()
      .post('/auth/refresh')
      .send({ refreshToken: refreshed.body.refreshToken })
      .expect(401);
  });

  it('updates a user profile', async () => {
    const user = await registerUser();
    const tokens = await loginUser();

    const response = await http()
      .patch(`/users/${user.id}`)
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({ firstName: 'Tiana', lastName: 'Mokoena' })
      .expect(200);

    expect(response.body.firstName).toBe('Tiana');
    expect(response.body).not.toHaveProperty('password');
  });

  it('changes a password and revokes existing sessions', async () => {
    const user = await registerUser();
    const tokens = await loginUser();

    await http()
      .patch(`/users/${user.id}/password`)
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({
        currentPassword: registration.password,
        newPassword: 'N3w!Passw0rd',
      })
      .expect(204);

    await http()
      .post('/auth/refresh')
      .send({ refreshToken: tokens.refreshToken })
      .expect(401);

    await http()
      .post('/auth/login')
      .send({ email: registration.email, password: registration.password })
      .expect(401);

    await loginUser('N3w!Passw0rd');
  });

  it('revokes the refresh token on logout', async () => {
    await registerUser();
    const tokens = await loginUser();

    await http()
      .post('/auth/logout')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({ refreshToken: tokens.refreshToken })
      .expect(200);

    await http()
      .post('/auth/refresh')
      .send({ refreshToken: tokens.refreshToken })
      .expect(401);
  });

  it('forbids a REQUESTER from user-management operations', async () => {
    const user = await registerUser();
    const tokens = await loginUser();
    const auth = (req: request.Test) =>
      req.set('Authorization', `Bearer ${tokens.accessToken}`);

    await auth(http().get('/users')).expect(403);

    await auth(http().get(`/users/${superAdmin.id}`)).expect(403);

    await auth(
      http().patch(`/users/${superAdmin.id}/status`).send({
        status: UserStatus.SUSPENDED,
      }),
    ).expect(403);

    await auth(http().delete(`/users/${superAdmin.id}`)).expect(403);

    // Self-service edits are still allowed.
    await auth(http().patch(`/users/${user.id}`).send({ firstName: 'Amara' })).expect(
      200,
    );
  });

  it('applies administrator permissions and limits', async () => {
    const created = await http()
      .post('/users')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        firstName: 'Ada',
        lastName: 'Admin',
        email: 'ada@fixtrack.test',
        password: 'Adm1n!Passw0rd',
        role: UserRole.ADMIN,
      })
      .expect(201);

    const adminLogin = await http()
      .post('/auth/login')
      .send({ email: 'ada@fixtrack.test', password: 'Adm1n!Passw0rd' })
      .expect(200);
    const adminToken = adminLogin.body.accessToken as string;

    const technician = await http()
      .post('/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Tia',
        lastName: 'Tech',
        email: 'tia@fixtrack.test',
        password: 'Tech!Passw0rd',
        role: UserRole.TECHNICIAN,
      })
      .expect(201);

    const list = await http()
      .get('/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(list.body.data.length).toBeGreaterThanOrEqual(3);
    expect(list.body.meta).toMatchObject({ page: 1, limit: 20 });
    expect(list.body.data.every((user: object) => !('password' in user))).toBe(true);

    // Privilege escalation is refused.
    await http()
      .post('/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Eve',
        lastName: 'Admin',
        email: 'eve@fixtrack.test',
        password: 'Adm1n!Passw0rd',
        role: UserRole.ADMIN,
      })
      .expect(403);

    await http()
      .patch(`/users/${superAdmin.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ firstName: 'Hacked' })
      .expect(403);

    await http()
      .delete(`/users/${superAdmin.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);

    // Suspending an account revokes its sessions and blocks sign-in.
    const technicianLogin = await http()
      .post('/auth/login')
      .send({ email: 'tia@fixtrack.test', password: 'Tech!Passw0rd' })
      .expect(200);

    await http()
      .patch(`/users/${technician.body.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: UserStatus.SUSPENDED })
      .expect(200);

    // Suspension revoked the session, so the refresh token is simply gone.
    await http()
      .post('/auth/refresh')
      .send({ refreshToken: technicianLogin.body.refreshToken })
      .expect(401);

    await http()
      .post('/auth/login')
      .send({ email: 'tia@fixtrack.test', password: 'Tech!Passw0rd' })
      .expect(403);

    // A SUPER_ADMIN may delete that admin account.
    await http()
      .delete(`/users/${created.body.id}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(204);

    await http()
      .get(`/users/${created.body.id}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(404);
  });

  it('validates UUIDs and unknown ids', async () => {
    await http()
      .get('/users/not-a-uuid')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(400);

    await http()
      .get('/users/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(404);
  });

  it('prevents a SUPER_ADMIN from deleting their own account', async () => {
    await http()
      .delete(`/users/${superAdmin.id}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(403);
  });
});
