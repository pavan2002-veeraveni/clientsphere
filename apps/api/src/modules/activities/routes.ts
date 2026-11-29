import { Router, type Request, type Response } from 'express';
import { ActivityType } from '@prisma/client';
import { createActivitySchema, paginationQuerySchema } from '@clientsphere/validation';
import { prisma } from '../../database/prisma.js';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { buildPaginationMeta, sendSuccess } from '../../utils/response.js';
import { dispatchAutomationEvent } from '../automation/routes.js';

export const activitiesRouter = Router();
activitiesRouter.use(authenticate, resolveTenant);

activitiesRouter.get(
  '/',
  requirePermission('activities', 'read'),
  validate({ query: paginationQuerySchema }),
  async (req: Request, res: Response) => {
    const { page, limit } = req.query as unknown as { page: number; limit: number };
    const orgId = req.auth!.organizationId;
    const type = req.query.type as ActivityType | undefined;
    const leadId = typeof req.query.leadId === 'string' ? req.query.leadId : undefined;
    const contactId = typeof req.query.contactId === 'string' ? req.query.contactId : undefined;
    const companyId = typeof req.query.companyId === 'string' ? req.query.companyId : undefined;
    const opportunityId = typeof req.query.opportunityId === 'string' ? req.query.opportunityId : undefined;

    const where = {
      organizationId: orgId,
      ...(type ? { type } : {}),
      ...(leadId || contactId || companyId || opportunityId
        ? {
            associations: {
              some: {
                ...(leadId ? { leadId } : {}),
                ...(contactId ? { contactId } : {}),
                ...(companyId ? { companyId } : {}),
                ...(opportunityId ? { opportunityId } : {}),
              },
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.activity.findMany({
        where,
        include: {
          actor: { select: { id: true, firstName: true, lastName: true } },
          associations: true,
          call: true,
          email: true,
          note: true,
          task: true,
        },
        orderBy: { occurredAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.activity.count({ where }),
    ]);

    sendSuccess(res, 'Activities retrieved', items, 200, buildPaginationMeta(page, limit, total));
  }
);

activitiesRouter.post(
  '/',
  requirePermission('activities', 'create'),
  validate({ body: createActivitySchema }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const activity = await prisma.$transaction(async (tx) => {
      const created = await tx.activity.create({
        data: {
          organizationId: orgId,
          actorId: req.auth!.userId,
          type: req.body.type,
          subject: req.body.subject,
          description: req.body.description || null,
          occurredAt: req.body.occurredAt ? new Date(req.body.occurredAt) : new Date(),
          completedAt: new Date(),
        },
      });

      if (req.body.leadId || req.body.contactId || req.body.companyId || req.body.opportunityId) {
        await tx.activityAssociation.create({
          data: {
            organizationId: orgId,
            activityId: created.id,
            leadId: req.body.leadId || null,
            contactId: req.body.contactId || null,
            companyId: req.body.companyId || null,
            opportunityId: req.body.opportunityId || null,
          },
        });
      }

      if (req.body.type === 'CALL' && req.body.call) {
        await tx.call.create({
          data: {
            organizationId: orgId,
            activityId: created.id,
            ...req.body.call,
          },
        });
      } else if (req.body.type === 'EMAIL' && req.body.email) {
        await tx.email.create({
          data: {
            organizationId: orgId,
            activityId: created.id,
            fromAddress: req.auth!.email,
            toAddress: req.body.email.toAddress,
            subject: req.body.email.subject,
            bodyText: req.body.email.bodyText,
            status: 'DELIVERED',
            isSandbox: true,
            sentAt: new Date(),
          },
        });
      } else if (req.body.type === 'NOTE') {
        await tx.note.create({
          data: {
            organizationId: orgId,
            activityId: created.id,
            content: req.body.description || req.body.subject,
          },
        });
      }

      return created;
    });

    void dispatchAutomationEvent({
      organizationId: orgId,
      eventType: 'ACTIVITY_COMPLETED',
      entityType: 'ACTIVITY',
      entityId: activity.id,
      actorId: req.auth!.userId,
      data: activity as unknown as Record<string, unknown>,
    });

    sendSuccess(res, 'Activity logged successfully', activity, 201);
  }
);
