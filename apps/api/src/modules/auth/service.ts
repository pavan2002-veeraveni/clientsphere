import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { SystemRoleCode, type Prisma } from '@prisma/client';
import { ERROR_CODES } from '@clientsphere/api-contracts';
import type { AuthUserDto, SystemRoleCode as SharedRoleCode } from '@clientsphere/shared-types';
import { prisma } from '../../database/prisma.js';
import {
  generateOpaqueToken,
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../../utils/crypto.js';
import { ConflictError, UnauthorizedError, ValidationError } from '../../utils/errors.js';
import { recordAudit } from '../audit/service.js';

const DEFAULT_ROLE_PERMISSIONS: Record<SystemRoleCode, string[]> = {
  CRM_ADMIN: ['*:*'],
  SALES_MANAGER: [
    'leads:read', 'leads:create', 'leads:update', 'leads:delete', 'leads:assign', 'leads:convert',
    'contacts:read', 'contacts:create', 'contacts:update', 'contacts:delete',
    'companies:read', 'companies:create', 'companies:update', 'companies:delete',
    'opportunities:read', 'opportunities:create', 'opportunities:update', 'opportunities:delete', 'opportunities:manage_team',
    'pipelines:read', 'pipelines:manage',
    'activities:read', 'activities:create',
    'tasks:read', 'tasks:create', 'tasks:update', 'tasks:delete',
    'imports:read', 'imports:create',
    'deduplication:read', 'deduplication:resolve',
    'automation:read', 'automation:manage',
    'analytics:read', 'integrations:read', 'audit:read', 'organization:read',
  ],
  SALES_REP: [
    'leads:read', 'leads:create', 'leads:update', 'leads:convert',
    'contacts:read', 'contacts:create', 'contacts:update',
    'companies:read', 'companies:create', 'companies:update',
    'opportunities:read', 'opportunities:create', 'opportunities:update', 'opportunities:manage_team',
    'pipelines:read', 'activities:read', 'activities:create',
    'tasks:read', 'tasks:create', 'tasks:update',
    'imports:read', 'deduplication:read', 'analytics:read', 'integrations:read',
  ],
  MARKETING_USER: [
    'leads:read', 'leads:create', 'leads:update',
    'contacts:read', 'companies:read',
    'activities:read', 'activities:create',
    'imports:read', 'imports:create',
    'deduplication:read', 'deduplication:resolve',
    'automation:read', 'automation:manage',
    'analytics:read', 'integrations:read', 'integrations:manage',
  ],
  SUPPORT_USER: [
    'contacts:read', 'companies:read', 'opportunities:read',
    'activities:read', 'activities:create',
    'tasks:read', 'tasks:create', 'tasks:update',
    'integrations:read',
  ],
};

function mapUserDto(user: {
  id: string;
  organizationId: string;
  email: string;
  firstName: string;
  lastName: string;
  jobTitle: string | null;
  organization: { name: string; slug: string };
  userRoles: Array<{
    role: {
      code: SystemRoleCode;
      rolePermissions: Array<{ permission: { resource: string; action: string } }>;
    };
  }>;
}): AuthUserDto {
  const roles = user.userRoles.map((ur) => ur.role.code as SharedRoleCode);
  const perms = new Set<string>();
  for (const ur of user.userRoles) {
    for (const rp of ur.role.rolePermissions) {
      perms.add(`${rp.permission.resource}:${rp.permission.action}`);
    }
  }
  return {
    id: user.id,
    organizationId: user.organizationId,
    organizationName: user.organization.name,
    organizationSlug: user.organization.slug,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    jobTitle: user.jobTitle,
    roles,
    permissions: Array.from(perms),
  };
}

export class AuthService {
  async login(input: {
    email: string;
    password: string;
    organizationSlug?: string;
    ipAddress?: string;
    userAgent?: string;
    requestId?: string;
  }) {
    const emailNorm = input.email.trim().toLowerCase();
    const candidates = await prisma.user.findMany({
      where: {
        email: emailNorm,
        ...(input.organizationSlug ? { organization: { slug: input.organizationSlug } } : {}),
      },
      include: {
        organization: true,
        userRoles: {
          include: {
            role: {
              include: { rolePermissions: { include: { permission: true } } },
            },
          },
        },
      },
    });

    if (candidates.length === 0) {
      throw new UnauthorizedError('Invalid email or password');
    }
    if (candidates.length > 1) {
      throw new ValidationError('Multiple organizations match this email; please specify organizationSlug', [
        { field: 'organizationSlug', message: 'Organization slug required for multi-tenant email' },
      ]);
    }

    const user = candidates[0]!;
    if (user.status !== 'ACTIVE') {
      throw new UnauthorizedError('Account is disabled or suspended');
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedError('Account temporarily locked due to repeated failed attempts');
    }

    const validPassword = await bcrypt.compare(input.password, user.passwordHash);
    if (!validPassword) {
      const nextAttempts = user.failedLoginAttempts + 1;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: nextAttempts,
          lockedUntil: nextAttempts >= 5 ? new Date(Date.now() + 15 * 60_000) : null,
        },
      });
      await recordAudit({
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'LOGIN_FAILED',
        resourceType: 'USER_SESSION',
        resourceId: user.id,
        requestId: input.requestId,
        ipAddress: input.ipAddress,
        isSensitive: true,
      });
      throw new UnauthorizedError('Invalid email or password');
    }

    const roles = user.userRoles.map((ur) => ur.role.code as SharedRoleCode);
    const csrfToken = generateOpaqueToken(16);
    const familyId = crypto.randomUUID();
    const jti = crypto.randomUUID();

    const { accessToken, refreshToken } = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.user.update({
        where: { id: user.id },
        data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
      });

      const session = await tx.userSession.create({
        data: {
          organizationId: user.organizationId,
          userId: user.id,
          ipAddress: input.ipAddress ?? null,
          userAgent: input.userAgent ?? null,
          expiresAt: new Date(Date.now() + 7 * 86_400_000),
        },
      });

      const signedRefresh = signRefreshToken({
        sub: user.id,
        orgId: user.organizationId,
        sessionId: session.id,
        familyId,
        jti,
      });

      await tx.refreshToken.create({
        data: {
          organizationId: user.organizationId,
          userId: user.id,
          sessionId: session.id,
          familyId,
          tokenHash: hashToken(signedRefresh),
          expiresAt: new Date(Date.now() + 7 * 86_400_000),
        },
      });

      const signedAccess = signAccessToken({
        sub: user.id,
        orgId: user.organizationId,
        sessionId: session.id,
        roles,
      });

      await recordAudit(
        {
          organizationId: user.organizationId,
          actorId: user.id,
          action: 'LOGIN_SUCCESS',
          resourceType: 'USER_SESSION',
          resourceId: session.id,
          requestId: input.requestId,
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
          isSensitive: true,
        },
        tx
      );

      return { accessToken: signedAccess, refreshToken: signedRefresh };
    });

    return {
      accessToken,
      refreshToken,
      csrfToken,
      user: mapUserDto(user),
    };
  }

  async registerOrganization(input: {
    organizationName: string;
    organizationSlug: string;
    firstName: string;
    lastName: string;
    email: string;
    password: string;
    ipAddress?: string;
    requestId?: string;
  }) {
    const existing = await prisma.organization.findUnique({ where: { slug: input.organizationSlug } });
    if (existing) {
      throw new ConflictError('Organization slug is already taken', ERROR_CODES.DUPLICATE_RECORD);
    }

    const passwordHash = await bcrypt.hash(input.password, 10);
    const permissions = await prisma.permission.findMany();

    const created = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const org = await tx.organization.create({
        data: { name: input.organizationName, slug: input.organizationSlug, plan: 'ENTERPRISE' },
      });

      const roleIds = new Map<SystemRoleCode, string>();
      for (const code of Object.values(SystemRoleCode)) {
        const role = await tx.role.create({
          data: {
            organizationId: org.id,
            code,
            name: code.replace('_', ' '),
            isSystem: true,
          },
        });
        roleIds.set(code, role.id);

        const allowed = DEFAULT_ROLE_PERMISSIONS[code];
        const matchingPerms = allowed.includes('*:*')
          ? permissions
          : permissions.filter((p) => allowed.includes(`${p.resource}:${p.action}`));

        if (matchingPerms.length > 0) {
          await tx.rolePermission.createMany({
            data: matchingPerms.map((p) => ({ roleId: role.id, permissionId: p.id })),
          });
        }
      }

      const user = await tx.user.create({
        data: {
          organizationId: org.id,
          email: input.email.trim().toLowerCase(),
          firstName: input.firstName,
          lastName: input.lastName,
          passwordHash,
          jobTitle: 'CRM Administrator',
        },
      });

      await tx.userRole.create({
        data: { userId: user.id, roleId: roleIds.get(SystemRoleCode.CRM_ADMIN)! },
      });

      const pipeline = await tx.pipeline.create({
        data: {
          organizationId: org.id,
          name: 'Default Sales Pipeline',
          isDefault: true,
        },
      });
      await tx.pipelineStage.createMany({
        data: [
          { organizationId: org.id, pipelineId: pipeline.id, name: 'Discovery', position: 1, probability: 15 },
          { organizationId: org.id, pipelineId: pipeline.id, name: 'Qualification', position: 2, probability: 35 },
          { organizationId: org.id, pipelineId: pipeline.id, name: 'Proposal', position: 3, probability: 70 },
          { organizationId: org.id, pipelineId: pipeline.id, name: 'Closed Won', position: 4, probability: 100, isWon: true, color: '#10b981' },
          { organizationId: org.id, pipelineId: pipeline.id, name: 'Closed Lost', position: 5, probability: 0, isLost: true, color: '#ef4444' },
        ],
      });

      await recordAudit(
        {
          organizationId: org.id,
          actorId: user.id,
          action: 'ORGANIZATION_ONBOARDED',
          resourceType: 'ORGANIZATION',
          resourceId: org.id,
          requestId: input.requestId,
          ipAddress: input.ipAddress,
          isSensitive: true,
        },
        tx
      );

      return { org, user };
    });

    return this.login({
      email: created.user.email,
      password: input.password,
      organizationSlug: created.org.slug,
      ipAddress: input.ipAddress,
      requestId: input.requestId,
    });
  }

  async refresh(rawToken: string, ipAddress?: string, requestId?: string) {
    try {
      verifyRefreshToken(rawToken);
    } catch {
      throw new UnauthorizedError('Invalid or expired refresh token');
    }

    const tokenHash = hashToken(rawToken);
    const stored = await prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            organization: true,
            userRoles: {
              include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
            },
          },
        },
        session: true,
      },
    });

    if (!stored) {
      throw new UnauthorizedError('Refresh token unrecognized');
    }

    // Reuse detection: if token already rotated or revoked, revoke entire family & session
    if (stored.revokedAt !== null || stored.replacedById !== null) {
      await prisma.$transaction(async (tx) => {
        await tx.refreshToken.updateMany({
          where: { familyId: stored.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await tx.userSession.update({
          where: { id: stored.sessionId },
          data: { revokedAt: new Date() },
        });
        await recordAudit(
          {
            organizationId: stored.organizationId,
            actorId: stored.userId,
            action: 'REFRESH_TOKEN_REUSE_DETECTED',
            resourceType: 'USER_SESSION',
            resourceId: stored.sessionId,
            requestId,
            ipAddress,
            isSensitive: true,
          },
          tx
        );
      });
      throw new UnauthorizedError(
        'Refresh token reuse detected; session revoked',
        ERROR_CODES.REFRESH_TOKEN_REUSE_DETECTED
      );
    }

    if (stored.expiresAt <= new Date() || stored.session.revokedAt !== null) {
      throw new UnauthorizedError('Session or refresh token expired');
    }

    const roles = stored.user.userRoles.map((ur) => ur.role.code as SharedRoleCode);
    const csrfToken = generateOpaqueToken(16);

    const { accessToken, refreshToken } = await prisma.$transaction(async (tx) => {
      const nextRefresh = signRefreshToken({
        sub: stored.userId,
        orgId: stored.organizationId,
        sessionId: stored.sessionId,
        familyId: stored.familyId,
        jti: crypto.randomUUID(),
      });

      const createdToken = await tx.refreshToken.create({
        data: {
          organizationId: stored.organizationId,
          userId: stored.userId,
          sessionId: stored.sessionId,
          familyId: stored.familyId,
          tokenHash: hashToken(nextRefresh),
          expiresAt: new Date(Date.now() + 7 * 86_400_000),
        },
      });

      await tx.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: new Date(), replacedById: createdToken.id },
      });

      await tx.userSession.update({
        where: { id: stored.sessionId },
        data: { lastActiveAt: new Date() },
      });

      const nextAccess = signAccessToken({
        sub: stored.userId,
        orgId: stored.organizationId,
        sessionId: stored.sessionId,
        roles,
      });

      return { accessToken: nextAccess, refreshToken: nextRefresh };
    });

    return {
      accessToken,
      refreshToken,
      csrfToken,
      user: mapUserDto(stored.user),
    };
  }

  async logout(sessionId: string, organizationId: string, userId: string, requestId?: string) {
    await prisma.$transaction(async (tx) => {
      await tx.userSession.updateMany({
        where: { id: sessionId, organizationId },
        data: { revokedAt: new Date() },
      });
      await tx.refreshToken.updateMany({
        where: { sessionId, organizationId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await recordAudit(
        {
          organizationId,
          actorId: userId,
          action: 'LOGOUT',
          resourceType: 'USER_SESSION',
          resourceId: sessionId,
          requestId,
        },
        tx
      );
    });
  }

  async forgotPassword(email: string, organizationSlug?: string) {
    const user = await prisma.user.findFirst({
      where: {
        email: email.trim().toLowerCase(),
        ...(organizationSlug ? { organization: { slug: organizationSlug } } : {}),
      },
    });
    if (!user) {
      return { resetRequested: true };
    }
    const rawResetToken = generateOpaqueToken(24);
    await prisma.user.update({
      where: { id: user.id },
      data: {
        resetTokenHash: hashToken(rawResetToken),
        resetTokenExpiresAt: new Date(Date.now() + 3600_000),
      },
    });
    await recordAudit({
      organizationId: user.organizationId,
      actorId: user.id,
      action: 'PASSWORD_RESET_REQUESTED',
      resourceType: 'USER',
      resourceId: user.id,
      isSensitive: true,
    });
    return {
      resetRequested: true,
      // Exposed strictly in sandbox/non-production response to enable automated end-to-end tests
      ...(process.env.NODE_ENV !== 'production' ? { sandboxResetToken: rawResetToken } : {}),
    };
  }

  async resetPassword(token: string, newPassword: string) {
    const tokenHash = hashToken(token);
    const user = await prisma.user.findFirst({
      where: {
        resetTokenHash: tokenHash,
        resetTokenExpiresAt: { gt: new Date() },
      },
    });
    if (!user) {
      throw new UnauthorizedError('Invalid or expired password reset token');
    }
    const passwordHash = await bcrypt.hash(newPassword, 10);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          resetTokenHash: null,
          resetTokenExpiresAt: null,
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      });
      await tx.userSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await recordAudit(
        {
          organizationId: user.organizationId,
          actorId: user.id,
          action: 'PASSWORD_RESET_COMPLETED',
          resourceType: 'USER',
          resourceId: user.id,
          isSensitive: true,
        },
        tx
      );
    });
  }

  async getMe(userId: string, organizationId: string) {
    const user = await prisma.user.findFirst({
      where: { id: userId, organizationId },
      include: {
        organization: true,
        userRoles: {
          include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
        },
      },
    });
    if (!user) throw new UnauthorizedError();
    return mapUserDto(user);
  }

  async listSessions(userId: string, organizationId: string) {
    return prisma.userSession.findMany({
      where: { userId, organizationId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        createdAt: true,
        lastActiveAt: true,
        expiresAt: true,
      },
      orderBy: { lastActiveAt: 'desc' },
    });
  }

  async revokeSession(sessionId: string, userId: string, organizationId: string, requestId?: string) {
    await prisma.$transaction(async (tx) => {
      await tx.userSession.updateMany({
        where: { id: sessionId, userId, organizationId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.refreshToken.updateMany({
        where: { sessionId, userId, organizationId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await recordAudit(
        {
          organizationId,
          actorId: userId,
          action: 'SESSION_REVOKED',
          resourceType: 'USER_SESSION',
          resourceId: sessionId,
          requestId,
          isSensitive: true,
        },
        tx
      );
    });
  }
}

export const authService = new AuthService();
