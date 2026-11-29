import { Router, type Request, type Response } from 'express';
import { ActivityType, TaskPriority, TaskStatus } from '@prisma/client';
import { createTaskSchema, paginationQuerySchema, updateTaskSchema } from '@clientsphere/validation';
import { prisma } from '../../database/prisma.js';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { NotFoundError } from '../../utils/errors.js';
import { buildPaginationMeta, sendSuccess } from '../../utils/response.js';

export const tasksRouter = Router();
tasksRouter.use(authenticate, resolveTenant);

tasksRouter.get(
  '/',
  requirePermission('tasks', 'read'),
  validate({ query: paginationQuerySchema }),
  async (req: Request, res: Response) => {
    const { page, limit } = req.query as unknown as { page: number; limit: number };
    const status = req.query.status as TaskStatus | undefined;
    const priority = req.query.priority as TaskPriority | undefined;
    const assigneeId = typeof req.query.assigneeId === 'string' ? req.query.assigneeId : undefined;

    const where = {
      organizationId: req.auth!.organizationId,
      ...(status ? { status } : {}),
      ...(priority ? { priority } : {}),
      ...(assigneeId ? { assigneeId } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.task.findMany({
        where,
        include: {
          assignee: { select: { id: true, firstName: true, lastName: true, email: true } },
          creator: { select: { id: true, firstName: true, lastName: true } },
          activity: { include: { associations: true } },
        },
        orderBy: [{ status: 'asc' }, { dueAt: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.task.count({ where }),
    ]);

    sendSuccess(res, 'Tasks retrieved', items, 200, buildPaginationMeta(page, limit, total));
  }
);

tasksRouter.post(
  '/',
  requirePermission('tasks', 'create'),
  validate({ body: createTaskSchema }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const assigneeId = req.body.assigneeId || req.auth!.userId;

    const task = await prisma.$transaction(async (tx) => {
      const act = await tx.activity.create({
        data: {
          organizationId: orgId,
          actorId: req.auth!.userId,
          type: ActivityType.TASK,
          subject: req.body.title,
          description: req.body.description || null,
        },
      });

      if (req.body.leadId || req.body.contactId || req.body.companyId || req.body.opportunityId) {
        await tx.activityAssociation.create({
          data: {
            organizationId: orgId,
            activityId: act.id,
            leadId: req.body.leadId || null,
            contactId: req.body.contactId || null,
            companyId: req.body.companyId || null,
            opportunityId: req.body.opportunityId || null,
          },
        });
      }

      const created = await tx.task.create({
        data: {
          organizationId: orgId,
          activityId: act.id,
          assigneeId,
          creatorId: req.auth!.userId,
          title: req.body.title,
          description: req.body.description || null,
          priority: req.body.priority,
          status: req.body.status,
          dueAt: req.body.dueAt ? new Date(req.body.dueAt) : null,
        },
        include: { assignee: { select: { id: true, firstName: true, lastName: true } } },
      });

      if (req.body.dueAt) {
        await tx.reminder.create({
          data: {
            organizationId: orgId,
            activityId: act.id,
            userId: assigneeId,
            title: `Task Due: ${req.body.title}`,
            remindAt: new Date(req.body.dueAt),
          },
        });
      }

      return created;
    });

    sendSuccess(res, 'Task created', task, 201);
  }
);

tasksRouter.patch(
  '/:id',
  requirePermission('tasks', 'update'),
  validate({ body: updateTaskSchema }),
  async (req: Request, res: Response) => {
    const existing = await prisma.task.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId },
    });
    if (!existing) throw new NotFoundError('Task');

    const completedAt =
      req.body.status === 'COMPLETED' ? new Date() : req.body.status ? null : existing.completedAt;

    const updated = await prisma.task.update({
      where: { id: existing.id },
      data: {
        ...(req.body.title !== undefined ? { title: req.body.title } : {}),
        ...(req.body.description !== undefined ? { description: req.body.description } : {}),
        ...(req.body.priority !== undefined ? { priority: req.body.priority } : {}),
        ...(req.body.status !== undefined ? { status: req.body.status, completedAt } : {}),
        ...(req.body.assigneeId !== undefined ? { assigneeId: req.body.assigneeId } : {}),
        ...(req.body.dueAt !== undefined ? { dueAt: req.body.dueAt ? new Date(req.body.dueAt) : null } : {}),
      },
    });
    sendSuccess(res, 'Task updated', updated);
  }
);

tasksRouter.delete('/:id', requirePermission('tasks', 'delete'), async (req: Request, res: Response) => {
  const existing = await prisma.task.findFirst({
    where: { id: String(req.params.id), organizationId: req.auth!.organizationId },
  });
  if (!existing) throw new NotFoundError('Task');
  await prisma.task.delete({ where: { id: existing.id } });
  sendSuccess(res, 'Task deleted', null);
});
