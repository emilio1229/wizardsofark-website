import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { Prisma } from '@prisma/client';
import { canonicalUsername, hashPassword } from '../auth/password';
import { AuthService } from '../auth/auth.service';

const accountSelect = {
  id: true, username: true, loginName: true, status: true, createdAt: true,
  role: { select: { id: true, name: true } },
} as const;
const permissionSelect = { permissions: { include: { permission: true } } } as const;

export const PERMISSION_OPTIONS = [
  { key: 'events.manage', label: 'Manage events', description: 'Configure events and review reward claims.' },
  { key: 'site.admin.access', label: 'Site administration', description: 'Open the Site Admin area.' },
  { key: 'users.manage', label: 'Manage users', description: 'Create, edit, delete and assign roles to users.' },
  { key: 'roles.manage', label: 'Manage roles', description: 'Create, edit, and delete roles.' },
  { key: 'servers.manage', label: 'Manage servers', description: 'Manage server content and settings.' },
  { key: 'council.manage', label: 'Manage council', description: 'Manage council content.' },
  { key: 'shop.manage', label: 'Manage shop', description: 'Manage shop content.' },
  { key: 'community.moderate', label: 'Moderate community', description: 'Moderate community activity.' },
  { key: 'community.media.manage', label: 'Manage community media', description: 'Upload, edit, and remove media.' },
] as const;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
  ) {}

  async listRoles(sessionToken: string | undefined) {
    await this.requireAnyPermission(sessionToken, ['roles.manage', 'users.manage']);
    return this.prisma.role.findMany({
      orderBy: { name: 'asc' },
      include: {
        permissions: { include: { permission: true } },
        _count: { select: { users: true } },
      },
    });
  }

  async listUsers(sessionToken: string | undefined) {
    await this.requirePermission(sessionToken, 'users.manage');
    return this.prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      select: accountSelect,
    });
  }

  async createUser(token: string | undefined, username: string, password: string) {
    await this.manager(token);
    const passwordHash = await hashPassword(password);
    try {
      return await this.prisma.user.create({
        data: { username, loginName: canonicalUsername(username), passwordHash, status: 'ACTIVE' },
        select: accountSelect,
      });
    } catch (error) {
      this.handleUnique(error);
    }
  }

  async editUser(token: string | undefined, id: string, username: string, password?: string) {
    await this.manager(token);
    const passwordHash = password === undefined ? undefined : await hashPassword(password);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const actor = await this.lockManager(tx, token);
        const target = await this.lockUser(tx, id);
        this.assertRoleAccess(actor, target.role);
        if (!target.passwordHash && !passwordHash) throw new ConflictException('Set a password to enable this account');
        const updated = await tx.user.update({
          where: { id }, select: accountSelect,
          data: { username, loginName: canonicalUsername(username), passwordHash, ...(target.status === 'PENDING' && { status: 'ACTIVE' }) },
        });
        if (passwordHash) await tx.authSession.deleteMany({ where: { userId: id } });
        return updated;
      });
    } catch (error) {
      this.handleUnique(error);
    }
  }

  async deleteUser(token: string | undefined, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const actor = await this.lockManager(tx, token);
      if (actor.id === id) throw new ForbiddenException('You cannot delete your own account');
      const target = await this.lockUser(tx, id);
      this.assertRoleAccess(actor, target.role);
      // Legacy invitation rows reference the account directly.
      await tx.invitation.deleteMany({ where: { OR: [{ createdBy: id }, { userId: id }] } });
      await tx.user.delete({ where: { id } });
    });
  }

  async assignUserRole(token: string | undefined, id: string, roleId: string | null) {
    return this.prisma.$transaction(async (tx) => {
      const actor = await this.lockManager(tx, token);
      if (actor.id === id) throw new ForbiddenException('You cannot change your own role');
      const target = await this.lockUser(tx, id);
      this.assertRoleAccess(actor, target.role);
      const next = roleId && await tx.role.findUnique({ where: { id: roleId }, include: permissionSelect });
      if (roleId && !next) throw new NotFoundException('Role not found');
      this.assertRoleAccess(actor, next || null);
      return tx.user.update({ where: { id }, data: { roleId }, select: accountSelect });
    });
  }

  private async lockManager(tx: Prisma.TransactionClient, token: string | undefined) {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(771380640)`;
    return this.manager(token, tx);
  }

  private async manager(token: string | undefined, tx?: Prisma.TransactionClient) {
    const actor = await this.authService.getUserFromSession(token, tx);
    if (actor.role !== 'admin' && !actor.permissions.includes('users.manage')) throw new ForbiddenException();
    return actor;
  }

  private async lockUser(tx: Prisma.TransactionClient, id: string) {
    const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "User" WHERE id = ${id}::uuid FOR UPDATE`;
    if (!row) throw new NotFoundException('User not found');
    return tx.user.findUniqueOrThrow({ where: { id }, include: { role: { include: permissionSelect } } });
  }

  private assertRoleAccess(
    actor: { role: string | null; permissions: string[] },
    role: { name: string; permissions: { permission: { key: string } }[] } | null,
  ) {
    if (actor.role !== 'admin' && role && (role.name === 'admin' ||
        role.permissions.some(({ permission }) => !actor.permissions.includes(permission.key)))) {
      throw new ForbiddenException('This role requires additional permissions');
    }
  }

  private handleUnique(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('Username is already in use');
    }
    throw error;
  }

  async createRole(
    sessionToken: string | undefined,
    name: string,
    description: string | undefined,
    permissionKeys: string[],
  ) {
    const actor = await this.authService.getUserFromSession(sessionToken);
    if (actor.role !== 'admin' && (!actor.permissions.includes('roles.manage') ||
        permissionKeys.some((key) => !actor.permissions.includes(key)))) throw new ForbiddenException();
    const permissions = await this.resolvePermissions(permissionKeys);
    return this.prisma.role.create({
      data: {
        name,
        description,
        permissions: {
          create: permissions.map((permission) => ({ permissionId: permission.id })),
        },
      },
      include: { permissions: { include: { permission: true } } },
    });
  }

  async updateRolePermissions(
    sessionToken: string | undefined,
    roleId: string,
    permissionKeys: string[],
  ) {
    const actor = await this.authService.getUserFromSession(sessionToken);
    if (actor.role !== 'admin' && (!actor.permissions.includes('roles.manage') ||
        permissionKeys.some((key) => !actor.permissions.includes(key)))) throw new ForbiddenException();
    const permissions = await this.resolvePermissions(permissionKeys);
    return this.prisma.$transaction(async (transaction) => {
      const role = await transaction.role.findUnique({ where: { id: roleId }, include: permissionSelect });
      if (!role) throw new NotFoundException('Role not found');
      this.assertRoleAccess(actor, role);
      await transaction.rolePermission.deleteMany({ where: { roleId } });
      return transaction.role.update({
        where: { id: roleId },
        data: {
          permissions: {
            create: permissions.map((permission) => ({ permissionId: permission.id })),
          },
        },
        include: { permissions: { include: { permission: true } } },
      });
    });
  }

  async listPermissions(sessionToken: string | undefined) {
    await this.requirePermission(sessionToken, 'roles.manage');
    return PERMISSION_OPTIONS;
  }

  async deleteRole(sessionToken: string | undefined, roleId: string): Promise<void> {
    await this.requirePermission(sessionToken, 'roles.manage');
    const role = await this.prisma.role.findUnique({
      where: { id: roleId },
      include: { _count: { select: { users: true } } },
    });
    if (!role) {
      throw new ForbiddenException('Role not found');
    }
    if (role.name === 'admin') {
      throw new ForbiddenException('The admin role cannot be deleted');
    }
    if (role._count.users > 0) {
      throw new ForbiddenException('Remove assigned users before deleting this role');
    }
    await this.prisma.$transaction(async (transaction) => {
      await transaction.invitation.deleteMany({ where: { roleId } });
      await transaction.role.delete({ where: { id: roleId } });
    });
  }

  private async requirePermission(sessionToken: string | undefined, permissionKey: string): Promise<void> {
    if (!(await this.authService.hasPermission(sessionToken, permissionKey))) {
      throw new ForbiddenException('Required permission is missing');
    }
  }

  private async requireAnyPermission(sessionToken: string | undefined, permissionKeys: string[]): Promise<void> {
    if (!(await this.authService.hasAnyPermission(sessionToken, permissionKeys))) {
      throw new ForbiddenException('Required permission is missing');
    }
  }

  private async resolvePermissions(permissionKeys: string[]) {
    const allowed = new Set<string>(PERMISSION_OPTIONS.map((option) => option.key));
    const invalid = permissionKeys.filter((key) => !allowed.has(key));
    if (invalid.length > 0) {
      throw new ForbiddenException(`Unknown permission: ${invalid[0]}`);
    }
    return Promise.all(
      permissionKeys.map((key) =>
        this.prisma.permission.upsert({ where: { key }, create: { key }, update: {} }),
      ),
    );
  }
}
