import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import {
  CustomFieldEntity,
  CustomFieldType,
  Prisma,
  ShareAccessLevel,
  SystemRoleCode,
  UserStatus,
} from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../database/prisma.js';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';
import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../audit/service.js';

export const organizationsRouter = Router();
organizationsRouter.use(authenticate, resolveTenant);

organizationsRouter.get('/current', requirePermission('organization', 'read'), async (req: Request, res: Response) => {
  const orgId = req.auth!.organizationId;
  const [organization, users, teams, roles, customFields] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId } }),
    prisma.user.findMany({
      where: { organizationId: orgId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        jobTitle: true,
        status: true,
        lastLoginAt: true,
        userRoles: { include: { role: { select: { id: true, code: true, name: true } } } },
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.team.findMany({
      where: { organizationId: orgId },
      include: {
        members: { include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } } },
      },
    }),
    prisma.role.findMany({
      where: { organizationId: orgId },
      include: { rolePermissions: { include: { permission: true } } },
    }),
    prisma.customField.findMany({ where: { organizationId: orgId } }),
  ]);

  sendSuccess(res, 'Organization context retrieved', {
    organization,
    users,
    teams,
    roles,
    customFields,
  });
});

const createUserSchema = z.object({
  email: z.string().email(),
  firstName: z.string().min(1).max(80),
  lastName: z.string().min(1).max(80),
  password: z.string().min(8).max(128),
  jobTitle: z.string().max(120).optional(),
  roleCode: z.enum(['CRM_ADMIN', 'SALES_MANAGER', 'SALES_REP', 'MARKETING_USER', 'SUPPORT_USER']),
});

organizationsRouter.post(
  '/users',
  requirePermission('organization', 'manage'),
  validate({ body: createUserSchema }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const emailNorm = req.body.email.trim().toLowerCase();
    const existing = await prisma.user.findUnique({
      where: { organizationId_email: { organizationId: orgId, email: emailNorm } },
    });
    if (existing) throw new ConflictError('User already exists in this organization');

    const role = await prisma.role.findUnique({
      where: { organizationId_code: { organizationId: orgId, code: req.body.roleCode as SystemRoleCode } },
    });
    if (!role) throw new NotFoundError('Role');

    const passwordHash = await bcrypt.hash(req.body.password, 10);
    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          organizationId: orgId,
          email: emailNorm,
          firstName: req.body.firstName,
          lastName: req.body.lastName,
          jobTitle: req.body.jobTitle || null,
          passwordHash,
        },
      });
      await tx.userRole.create({ data: { userId: user.id, roleId: role.id } });
      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'USER_CREATED',
          resourceType: 'USER',
          resourceId: user.id,
          requestId: req.requestId,
          changes: { roleCode: req.body.roleCode },
          isSensitive: true,
        },
        tx
      );
      return user;
    });

    sendSuccess(
      res,
      'User created successfully',
      { id: created.id, email: created.email, firstName: created.firstName, lastName: created.lastName },
      201
    );
  }
);

organizationsRouter.post(
  '/teams',
  requirePermission('organization', 'manage'),
  validate({ body: z.object({ name: z.string().min(2).max(120), description: z.string().optional() }) }),
  async (req: Request, res: Response) => {
    const team = await prisma.team.create({
      data: {
        organizationId: req.auth!.organizationId,
        name: req.body.name,
        description: req.body.description || null,
      },
    });
    sendSuccess(res, 'Team created', team, 201);
  }
);

organizationsRouter.post(
  '/teams/:teamId/members',
  requirePermission('organization', 'manage'),
  validate({ body: z.object({ userId: z.string().min(1), isLead: z.boolean().default(false) }) }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const member = await prisma.teamMember.upsert({
      where: { teamId_userId: { teamId: String(req.params.teamId), userId: req.body.userId } },
      update: { isLead: req.body.isLead },
      create: {
        organizationId: orgId,
        teamId: String(req.params.teamId),
        userId: req.body.userId,
        isLead: req.body.isLead,
      },
    });
    sendSuccess(res, 'Team member assigned', member, 201);
  }
);

organizationsRouter.post(
  '/custom-fields',
  requirePermission('organization', 'manage'),
  validate({
    body: z.object({
      entityType: z.enum(['LEAD', 'CONTACT', 'COMPANY', 'OPPORTUNITY']),
      key: z.string().regex(/^[a-z0-9_]+$/),
      label: z.string().min(1).max(100),
      fieldType: z.enum(['TEXT', 'NUMBER', 'BOOLEAN', 'DATE', 'SELECT']),
      options: z.array(z.string()).default([]),
      isRequired: z.boolean().default(false),
    }),
  }),
  async (req: Request, res: Response) => {
    const field = await prisma.customField.create({
      data: {
        organizationId: req.auth!.organizationId,
        entityType: req.body.entityType as CustomFieldEntity,
        key: req.body.key,
        label: req.body.label,
        fieldType: req.body.fieldType as CustomFieldType,
        options: req.body.options,
        isRequired: req.body.isRequired,
      },
    });
    sendSuccess(res, 'Custom field created', field, 201);
  }
);

organizationsRouter.get('/notifications', async (req: Request, res: Response) => {
  const items = await prisma.notification.findMany({
    where: { organizationId: req.auth!.organizationId, userId: req.auth!.userId },
    orderBy: { createdAt: 'desc' },
    take: 30,
  });
  sendSuccess(res, 'Notifications retrieved', items);
});

organizationsRouter.post('/notifications/:id/read', async (req: Request, res: Response) => {
  await prisma.notification.updateMany({
    where: {
      id: String(req.params.id),
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
    },
    data: { readAt: new Date() },
  });
  sendSuccess(res, 'Notification marked read', null);
});

organizationsRouter.patch(
  '/current',
  requirePermission('organization', 'manage'),
  validate({
    body: z.object({
      name: z.string().min(2).max(120).optional(),
      settings: z.record(z.unknown()).optional(),
    }),
  }),
  async (req: Request, res: Response) => {
    const updated = await prisma.organization.update({
      where: { id: req.auth!.organizationId },
      data: {
        ...(req.body.name ? { name: req.body.name } : {}),
        ...(req.body.settings ? { settings: req.body.settings as Prisma.InputJsonValue } : {}),
      },
    });
    await recordAudit({
      organizationId: req.auth!.organizationId,
      actorId: req.auth!.userId,
      action: 'ORGANIZATION_UPDATED',
      resourceType: 'ORGANIZATION',
      resourceId: updated.id,
      requestId: req.requestId,
      isSensitive: true,
    });
    sendSuccess(res, 'Organization settings updated', updated);
  }
);

organizationsRouter.patch(
  '/users/:id/status',
  requirePermission('organization', 'manage'),
  validate({ body: z.object({ status: z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']) }) }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const targetId = String(req.params.id);
    const user = await prisma.user.findFirst({ where: { id: targetId, organizationId: orgId } });
    if (!user) throw new NotFoundError('User');

    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.user.update({
        where: { id: user.id },
        data: { status: req.body.status as UserStatus },
        select: { id: true, email: true, status: true },
      });
      if (req.body.status !== 'ACTIVE') {
        await tx.userSession.updateMany({
          where: { userId: user.id, organizationId: orgId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'USER_STATUS_CHANGED',
          resourceType: 'USER',
          resourceId: user.id,
          requestId: req.requestId,
          changes: { previousStatus: user.status, newStatus: req.body.status },
          isSensitive: true,
        },
        tx
      );
      return next;
    });

    sendSuccess(res, 'User account status updated', updated);
  }
);

organizationsRouter.get('/shares', requirePermission('organization', 'read'), async (req: Request, res: Response) => {
  const shares = await prisma.recordShare.findMany({
    where: { organizationId: req.auth!.organizationId },
    include: {
      sharedWith: { select: { id: true, firstName: true, lastName: true, email: true } },
      grantedBy: { select: { id: true, firstName: true, lastName: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  sendSuccess(res, 'Record shares retrieved', shares);
});

organizationsRouter.post(
  '/shares',
  requirePermission('organization', 'read'),
  validate({
    body: z.object({
      entityType: z.enum(['LEAD', 'OPPORTUNITY']),
      entityId: z.string().min(1),
      sharedWithId: z.string().min(1),
      accessLevel: z.enum(['READ', 'WRITE']).default('READ'),
    }),
  }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const recipient = await prisma.user.findFirst({
      where: { id: req.body.sharedWithId, organizationId: orgId, status: 'ACTIVE' },
    });
    if (!recipient) throw new NotFoundError('Share recipient user');

    const share = await prisma.recordShare.upsert({
      where: {
        organizationId_entityType_entityId_sharedWithId: {
          organizationId: orgId,
          entityType: req.body.entityType,
          entityId: req.body.entityId,
          sharedWithId: recipient.id,
        },
      },
      update: { accessLevel: req.body.accessLevel as ShareAccessLevel },
      create: {
        organizationId: orgId,
        entityType: req.body.entityType,
        entityId: req.body.entityId,
        sharedWithId: recipient.id,
        grantedById: req.auth!.userId,
        accessLevel: req.body.accessLevel as ShareAccessLevel,
      },
    });
    await recordAudit({
      organizationId: orgId,
      actorId: req.auth!.userId,
      action: 'RECORD_SHARED',
      resourceType: req.body.entityType,
      resourceId: req.body.entityId,
      requestId: req.requestId,
      changes: { sharedWithId: recipient.id, accessLevel: req.body.accessLevel },
      isSensitive: true,
    });
    sendSuccess(res, 'Record shared successfully', share, 201);
  }
);

organizationsRouter.delete('/shares/:id', async (req: Request, res: Response) => {
  await prisma.recordShare.deleteMany({
    where: { id: String(req.params.id), organizationId: req.auth!.organizationId },
  });
  sendSuccess(res, 'Record share revoked', null);
});

organizationsRouter.get('/custom-field-values/:entityId', async (req: Request, res: Response) => {
  const values = await prisma.customFieldValue.findMany({
    where: { organizationId: req.auth!.organizationId, entityId: String(req.params.entityId) },
    include: { customField: true },
  });
  sendSuccess(res, 'Custom field values retrieved', values);
});

organizationsRouter.put(
  '/custom-field-values',
  validate({
    body: z.object({
      customFieldId: z.string().min(1),
      entityId: z.string().min(1),
      value: z.unknown(),
    }),
  }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const field = await prisma.customField.findFirst({
      where: { id: req.body.customFieldId, organizationId: orgId },
    });
    if (!field) throw new NotFoundError('Custom field');

    const saved = await prisma.customFieldValue.upsert({
      where: { customFieldId_entityId: { customFieldId: field.id, entityId: req.body.entityId } },
      update: { value: req.body.value as Prisma.InputJsonValue },
      create: {
        organizationId: orgId,
        customFieldId: field.id,
        entityId: req.body.entityId,
        value: req.body.value as Prisma.InputJsonValue,
      },
    });
    sendSuccess(res, 'Custom field value saved', saved);
  }
);
