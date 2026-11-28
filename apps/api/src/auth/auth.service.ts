import { Injectable, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { canonicalUsername, hashPassword, passwordMatches, usernamePattern } from './password';

export const SESSION_COOKIE = 'woa_session';
export const SESSION_SECONDS = 30 * 24 * 60 * 60;
const roleWithPermissions = { include: { permissions: { include: { permission: true } } } } as const;

function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function accountView(user: Prisma.UserGetPayload<{ include: { role: typeof roleWithPermissions } }>) {
  return {
    id: user.id,
    username: user.username,
    role: user.role?.name ?? null,
    permissions: user.role?.permissions.map(({ permission }) => permission.key) ?? [],
  };
}

@Injectable()
export class AuthService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    const username = process.env.AUTH_BOOTSTRAP_USERNAME?.trim();
    const password = process.env.AUTH_BOOTSTRAP_PASSWORD;
    if (!username && !password) return;
    if (!username || !usernamePattern.test(username) || !password || password.length < 12 || password.length > 128) {
      throw new Error('Invalid administrator bootstrap configuration');
    }
    const passwordHash = await hashPassword(password);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(771380640)`;
      if (await tx.user.count({ where: { status: 'ACTIVE', passwordHash: { not: null }, role: { name: 'admin' } } })) return;
      const role = await tx.role.upsert({
        where: { name: 'admin' }, update: {}, create: { name: 'admin', description: 'Full site administration' },
      });
      const loginName = canonicalUsername(username);
      if (await tx.user.findUnique({ where: { loginName }, select: { id: true } })) {
        throw new Error('Administrator bootstrap username is already taken');
      }
      await tx.user.create({ data: { username, loginName, passwordHash, status: 'ACTIVE', roleId: role.id } });
    });
  }

  async login(username: string, password: string) {
    const user = await this.prisma.user.findUnique({
      where: { loginName: canonicalUsername(username) }, include: { role: roleWithPermissions },
    });
    if (!(await passwordMatches(password, user?.passwordHash)) || !user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Invalid username or password');
    }
    const token = randomBytes(32).toString('hex');
    await this.prisma.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<{ passwordHash: string | null; status: string }[]>
        `SELECT "passwordHash", status FROM "User" WHERE id = ${user.id}::uuid FOR UPDATE`;
      if (!current || current.passwordHash !== user.passwordHash || current.status !== 'ACTIVE') {
        throw new UnauthorizedException('Invalid username or password');
      }
      await tx.authSession.create({
        data: { userId: user.id, tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + SESSION_SECONDS * 1000) },
      });
    });
    return { token, user: accountView(user) };
  }

  async getUserFromSession(token: string | undefined, db: Prisma.TransactionClient = this.prisma) {
    if (!token) throw new UnauthorizedException('Authentication required');
    const session = await db.authSession.findUnique({
      where: { tokenHash: tokenHash(token) },
      include: { user: { include: { role: roleWithPermissions } } },
    });
    if (!session || session.expiresAt <= new Date() || session.user.status !== 'ACTIVE' || !session.user.passwordHash) {
      throw new UnauthorizedException('Session expired');
    }
    return accountView(session.user);
  }

  async logout(token: string | undefined) {
    if (token) await this.prisma.authSession.deleteMany({ where: { tokenHash: tokenHash(token) } });
  }

  async hasPermission(token: string | undefined, permission: string) {
    return this.hasAnyPermission(token, [permission]);
  }

  async hasAnyPermission(token: string | undefined, permissions: string[]) {
    try {
      const user = await this.getUserFromSession(token);
      return user.role === 'admin' || permissions.some((permission) => user.permissions.includes(permission));
    } catch {
      return false;
    }
  }
}
