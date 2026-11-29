import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { CustomFieldEntity, CustomFieldType, SystemRoleCode } from '@prisma/client';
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
