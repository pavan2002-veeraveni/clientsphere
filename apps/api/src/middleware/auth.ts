import type { NextFunction, Request, Response } from 'express';
import type { SystemRoleCode } from '@clientsphere/shared-types';
import { prisma } from '../database/prisma.js';
import { verifyAccessToken } from '../utils/crypto.js';
import { ForbiddenError, TenantIsolationError, UnauthorizedError } from '../utils/errors.js';
import { ERROR_CODES } from '@clientsphere/api-contracts';

export interface AuthContext {
  userId: string;
  organizationId: string;
  sessionId: string;
  email: string;
  firstName: string;
  lastName: string;
  roles: SystemRoleCode[];
  permissions: Set<string>;
  teamIds: string[];
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.header('authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedError('Missing or malformed Authorization header');
    }

    const token = authHeader.slice(7).trim();
    const claims = verifyAccessToken(token);

    const session = await prisma.userSession.findUnique({
      where: { id: claims.sessionId },
      select: { id: true, revokedAt: true, expiresAt: true, userId: true, organizationId: true },
    });

    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt <= new Date() ||
      session.userId !== claims.sub ||
      session.organizationId !== claims.orgId
    ) {
      throw new UnauthorizedError('Session expired or revoked');
    }

    const user = await prisma.user.findUnique({
      where: { id: claims.sub },
      include: {
        userRoles: {
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: { permission: true },
                },
              },
            },
          },
        },
        teamMemberships: {
          select: { teamId: true },
        },
      },
    });

    if (!user || user.status !== 'ACTIVE' || user.organizationId !== claims.orgId) {
      throw new UnauthorizedError('Account inactive or invalid tenant binding');
    }

    const roles: SystemRoleCode[] = [];
    const permissions = new Set<string>();

    for (const ur of user.userRoles) {
      roles.push(ur.role.code as SystemRoleCode);
      for (const rp of ur.role.rolePermissions) {
        permissions.add(`${rp.permission.resource}:${rp.permission.action}`);
      }
    }

    req.auth = {
      userId: user.id,
      organizationId: user.organizationId,
      sessionId: session.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      roles,
      permissions,
      teamIds: user.teamMemberships.map((t) => t.teamId),
    };

    next();
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      next(err);
      return;
    }
    next(new UnauthorizedError('Invalid or expired access token'));
  }
}

export function resolveTenant(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) {
    next(new UnauthorizedError());
    return;
  }

  const headerOrg = req.header('x-organization-id');
  const queryOrg = typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined;
  const bodyOrg =
    req.body && typeof req.body === 'object' && 'organizationId' in req.body
      ? String((req.body as Record<string, unknown>).organizationId)
      : undefined;

  for (const supplied of [headerOrg, queryOrg, bodyOrg]) {
    if (supplied && supplied !== req.auth.organizationId) {
      next(new TenantIsolationError('Cross-organization access attempt blocked'));
      return;
    }
  }

  next();
}

export function requirePermission(resource: string, action: string) {
  const key = `${resource}:${action}`;
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError());
      return;
    }
    if (req.auth.roles.includes('CRM_ADMIN') || req.auth.permissions.has(key)) {
      next();
      return;
    }
    next(new ForbiddenError(`Missing required permission: ${key}`));
  };
}

export function verifyCsrfCookie(req: Request, _res: Response, next: NextFunction): void {
  const cookieToken = req.cookies?.cs_csrf as string | undefined;
  const headerToken = req.header('x-csrf-token');

  if (!cookieToken || !headerToken || cookieToken !== headerToken) {
    next(new ForbiddenError('Invalid CSRF token', ERROR_CODES.CSRF_INVALID));
    return;
  }

  next();
}
