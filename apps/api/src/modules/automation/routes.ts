import { Router, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import {
  AutomationExecutionStatus,
  AutomationTriggerType,
  LeadStatus,
  Prisma,
  TaskPriority,
  ActivityType,
} from '@prisma/client';
import { createAutomationRuleSchema } from '@clientsphere/validation';
import { z } from 'zod';
import { prisma } from '../../database/prisma.js';
import { logger } from '../../config/logger.js';
import { safeEnqueue } from '../../jobs/queues.js';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { NotFoundError, ValidationError } from '../../utils/errors.js';
import { buildPaginationMeta, sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../audit/service.js';

export interface AutomationEventPayload {
  organizationId: string;
  eventType: AutomationTriggerType;
  entityType: string;
  entityId: string;
  actorId?: string;
  data: Record<string, unknown>;
  correlationId?: string;
  depth?: number;
  originChain?: string[];
  idempotencyKey?: string;
}

export function evaluateCondition(
  condition: { field: string; operator: string; value: unknown },
  data: Record<string, unknown>
): boolean {
  const actual = data[condition.field];
  const expected = condition.value;

  switch (condition.operator) {
    case 'eq':
      return actual === expected;
    case 'neq':
      return actual !== expected;
    case 'gt':
      return Number(actual) > Number(expected);
    case 'gte':
      return Number(actual) >= Number(expected);
    case 'lt':
      return Number(actual) < Number(expected);
    case 'lte':
      return Number(actual) <= Number(expected);
    case 'contains':
      return String(actual ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase());
    case 'in':
      return Array.isArray(expected) && expected.includes(actual);
    default:
      return false;
  }
}

export function evaluateRuleConditions(
  conditions: Array<{ field: string; operator: string; value: unknown; logicalGroup: string }>,
  data: Record<string, unknown>
): boolean {
  if (conditions.length === 0) return true;
  const andConditions = conditions.filter((c) => c.logicalGroup !== 'OR');
  const orConditions = conditions.filter((c) => c.logicalGroup === 'OR');

  const andPassed =
    andConditions.length === 0 || andConditions.every((c) => evaluateCondition(c, data));
  const orPassed =
    orConditions.length === 0 || orConditions.some((c) => evaluateCondition(c, data));

  return andPassed && orPassed;
}

export async function executeRuleForEvent(
  ruleId: string,
  event: AutomationEventPayload,
  existingExecutionId?: string
): Promise<{ status: AutomationExecutionStatus; executionId: string }> {
  const rule = await prisma.automationRule.findFirst({
    where: { id: ruleId, organizationId: event.organizationId },
    include: {
      conditions: true,
      actions: { orderBy: { position: 'asc' } },
    },
  });

  if (!rule || !rule.isActive) {
    throw new NotFoundError('Active automation rule');
  }

  const depth = event.depth ?? 0;
  const originChain = event.originChain ?? [];
  const correlationId = event.correlationId ?? crypto.randomUUID();
  const idempotencyKey =
    event.idempotencyKey ?? `${rule.id}:${event.eventType}:${event.entityId}:${correlationId}`;

  // Loop & cycle protection
  if (depth > rule.maxDepth || originChain.includes(rule.id)) {
    const skipped = await prisma.automationExecution.upsert({
      where: {
        organizationId_idempotencyKey: {
          organizationId: event.organizationId,
          idempotencyKey: `${idempotencyKey}:loop`,
        },
      },
      update: {},
      create: {
        organizationId: event.organizationId,
        ruleId: rule.id,
        eventType: event.eventType,
        entityType: event.entityType,
        entityId: event.entityId,
        idempotencyKey: `${idempotencyKey}:loop`,
        correlationId,
        depth,
        originChain,
        status: AutomationExecutionStatus.SKIPPED_LOOP,
        completedAt: new Date(),
        errorMessage: `Loop guard triggered (depth=${depth}, maxDepth=${rule.maxDepth})`,
      },
    });
    await prisma.automationExecutionLog.create({
      data: {
        organizationId: event.organizationId,
        executionId: skipped.id,
        level: 'WARN',
        step: 'LOOP_GUARD',
        message: 'Skipped execution to prevent infinite automation cycle',
        details: { depth, maxDepth: rule.maxDepth, originChain },
      },
    });
    return { status: AutomationExecutionStatus.SKIPPED_LOOP, executionId: skipped.id };
  }

  // Idempotency guard for new executions
  if (!existingExecutionId) {
    const existing = await prisma.automationExecution.findUnique({
      where: {
        organizationId_idempotencyKey: {
          organizationId: event.organizationId,
          idempotencyKey,
        },
      },
    });
    if (existing && existing.status === AutomationExecutionStatus.COMPLETED) {
      return { status: existing.status, executionId: existing.id };
    }
  }

  const execution = existingExecutionId
    ? await prisma.automationExecution.update({
        where: { id: existingExecutionId },
        data: {
          status: AutomationExecutionStatus.RUNNING,
          attemptCount: { increment: 1 },
          startedAt: new Date(),
          errorMessage: null,
        },
      })
    : await prisma.automationExecution.create({
        data: {
          organizationId: event.organizationId,
          ruleId: rule.id,
          eventType: event.eventType,
          entityType: event.entityType,
          entityId: event.entityId,
          idempotencyKey,
          correlationId,
          depth,
          originChain,
          status: AutomationExecutionStatus.RUNNING,
          attemptCount: 1,
          startedAt: new Date(),
        },
      });

  try {
    const matched = evaluateRuleConditions(rule.conditions, event.data);
    await prisma.automationExecutionLog.create({
      data: {
        organizationId: event.organizationId,
        executionId: execution.id,
        level: 'INFO',
        step: 'CONDITION_EVALUATION',
        message: matched ? 'All rule conditions satisfied' : 'Rule conditions did not match',
        details: { matched, conditionCount: rule.conditions.length },
      },
    });

    if (!matched) {
      await prisma.automationExecution.update({
        where: { id: execution.id },
        data: { status: AutomationExecutionStatus.COMPLETED, completedAt: new Date() },
      });
      return { status: AutomationExecutionStatus.COMPLETED, executionId: execution.id };
    }

    for (const action of rule.actions) {
      const cfg = (action.config ?? {}) as Record<string, unknown>;
      if (action.actionType === 'CREATE_TASK') {
        const assigneeId = String(cfg.assigneeId || event.data.ownerId || event.actorId || rule.createdById);
        const dueHours = Number(cfg.dueInHours ?? 24);
        const title = String(cfg.title || `Follow up on ${event.entityType}`);
        const priority = (String(cfg.priority || 'MEDIUM') as TaskPriority) || TaskPriority.MEDIUM;

        const act = await prisma.activity.create({
          data: {
            organizationId: event.organizationId,
            actorId: assigneeId,
            type: ActivityType.TASK,
            subject: title,
            description: `Generated by automation rule: ${rule.name}`,
          },
        });
        await prisma.task.create({
          data: {
            organizationId: event.organizationId,
            activityId: act.id,
            assigneeId,
            creatorId: rule.createdById,
            title,
            priority,
            dueAt: new Date(Date.now() + dueHours * 3600_000),
          },
        });
        if (event.entityType === 'LEAD') {
          await prisma.activityAssociation.create({
            data: { organizationId: event.organizationId, activityId: act.id, leadId: event.entityId },
          });
        } else if (event.entityType === 'OPPORTUNITY') {
          await prisma.activityAssociation.create({
            data: { organizationId: event.organizationId, activityId: act.id, opportunityId: event.entityId },
          });
        }
      } else if (action.actionType === 'NOTIFY_USER') {
        const targetUserId = String(cfg.userId || event.data.ownerId || rule.createdById);
        await prisma.notification.create({
          data: {
            organizationId: event.organizationId,
            userId: targetUserId,
            title: String(cfg.title || `Automation: ${rule.name}`),
            message: String(cfg.message || `Triggered on ${event.entityType} (${event.entityId})`),
            category: 'AUTOMATION',
          },
        });
      } else if (action.actionType === 'ASSIGN_LEAD' && event.entityType === 'LEAD') {
        const targetOwnerId = String(cfg.ownerId || rule.createdById);
        await prisma.lead.updateMany({
          where: { id: event.entityId, organizationId: event.organizationId },
          data: { ownerId: targetOwnerId, version: { increment: 1 } },
        });
      } else if (action.actionType === 'UPDATE_FIELD' && event.entityType === 'LEAD') {
        const field = String(cfg.field || '');
        if (field === 'status' && typeof cfg.value === 'string') {
          await prisma.lead.updateMany({
            where: { id: event.entityId, organizationId: event.organizationId },
            data: { status: cfg.value as LeadStatus, version: { increment: 1 } },
          });
        }
      } else if (action.actionType === 'SEND_SANDBOX_EMAIL') {
        const toAddress = String(cfg.toAddress || event.data.email || '');
        if (toAddress) {
          const act = await prisma.activity.create({
            data: {
              organizationId: event.organizationId,
              actorId: rule.createdById,
              type: ActivityType.EMAIL,
              subject: String(cfg.subject || 'Automated Follow-up (Sandbox)'),
              completedAt: new Date(),
            },
          });
          await prisma.email.create({
            data: {
              organizationId: event.organizationId,
              activityId: act.id,
              fromAddress: 'automation@sandbox.clientsphere.local',
              toAddress,
              subject: String(cfg.subject || 'Automated Follow-up (Sandbox)'),
              bodyText: String(cfg.bodyText || 'Hello from ClientSphere Sandbox Automation.'),
              status: 'DELIVERED',
              isSandbox: true,
              sentAt: new Date(),
            },
          });
        }
      } else if (action.actionType === 'SCHEDULE_FOLLOW_UP') {
        const delaySec = Number(cfg.delaySeconds ?? 3600);
        const sched = await prisma.scheduledJob.create({
          data: {
            organizationId: event.organizationId,
            jobType: 'FOLLOW_UP_REMINDER',
            payload: { entityType: event.entityType, entityId: event.entityId, ruleId: rule.id },
            runAt: new Date(Date.now() + delaySec * 1000),
          },
        });
        await safeEnqueue(
          'FOLLOW_UPS',
          'follow-up',
          { scheduledJobId: sched.id, organizationId: event.organizationId },
          { delay: delaySec * 1000 }
        );
      } else if (action.actionType === 'TRIGGER_WORKFLOW') {
        const nextEventType = (cfg.eventType as AutomationTriggerType) || event.eventType;
        await dispatchAutomationEvent({
          ...event,
          eventType: nextEventType,
          correlationId,
          depth: depth + 1,
          originChain: [...originChain, rule.id],
          idempotencyKey: undefined,
        });
      }

      await prisma.automationExecutionLog.create({
        data: {
          organizationId: event.organizationId,
          executionId: execution.id,
          level: 'INFO',
          step: `ACTION_${action.actionType}`,
          message: `Executed action ${action.actionType}`,
          details: cfg as Prisma.InputJsonValue,
        },
      });
    }

    await prisma.automationExecution.update({
      where: { id: execution.id },
      data: { status: AutomationExecutionStatus.COMPLETED, completedAt: new Date() },
    });
    return { status: AutomationExecutionStatus.COMPLETED, executionId: execution.id };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Automation execution failed';
    await prisma.automationExecution.update({
      where: { id: execution.id },
      data: { status: AutomationExecutionStatus.FAILED, errorMessage: message, completedAt: new Date() },
    });
    await prisma.automationExecutionLog.create({
      data: {
        organizationId: event.organizationId,
        executionId: execution.id,
        level: 'ERROR',
        step: 'EXECUTION_FAILED',
        message,
      },
    });
    throw err;
  }
}

export async function dispatchAutomationEvent(event: AutomationEventPayload): Promise<void> {
  try {
    const triggers = await prisma.automationTrigger.findMany({
      where: {
        organizationId: event.organizationId,
        eventType: event.eventType,
        rule: { isActive: true },
      },
      include: { rule: true },
    });

    for (const trig of triggers) {
      const enqueueRes = await safeEnqueue(
        'AUTOMATION',
        'execute-automation',
        { ruleId: trig.ruleId, event },
        { delay: trig.rule.delaySeconds > 0 ? trig.rule.delaySeconds * 1000 : undefined }
      );
      // Execute immediately in-process when Redis is offline & rule has no delay
      if (!enqueueRes.queued && trig.rule.delaySeconds === 0) {
        await executeRuleForEvent(trig.ruleId, event).catch((err) => {
          logger.error({ err, ruleId: trig.ruleId }, 'In-process automation execution error');
        });
      }
    }
  } catch (err) {
    logger.warn({ err, eventType: event.eventType }, 'Failed dispatching automation event');
  }
}

export const automationRouter = Router();
automationRouter.use(authenticate, resolveTenant);

automationRouter.get('/rules', requirePermission('automation', 'read'), async (req: Request, res: Response) => {
  const rules = await prisma.automationRule.findMany({
    where: { organizationId: req.auth!.organizationId },
    include: { triggers: true, conditions: true, actions: { orderBy: { position: 'asc' } } },
    orderBy: { createdAt: 'desc' },
  });
  sendSuccess(res, 'Automation rules retrieved', rules);
});

automationRouter.post(
  '/rules',
  requirePermission('automation', 'manage'),
  validate({ body: createAutomationRuleSchema }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const body = req.body as z.infer<typeof createAutomationRuleSchema>;

    const rule = await prisma.$transaction(async (tx) => {
      const created = await tx.automationRule.create({
        data: {
          organizationId: orgId,
          createdById: req.auth!.userId,
          name: body.name,
          description: body.description,
          isActive: body.isActive,
          delaySeconds: body.delaySeconds,
          maxDepth: body.maxDepth,
          triggers: {
            create: body.triggers.map((t) => ({
              organizationId: orgId,
              eventType: t.eventType,
              config: t.config as Prisma.InputJsonValue,
            })),
          },
          conditions: {
            create: body.conditions.map((c) => ({
              organizationId: orgId,
              field: c.field,
              operator: c.operator,
              value: c.value as Prisma.InputJsonValue,
              logicalGroup: c.logicalGroup,
            })),
          },
          actions: {
            create: body.actions.map((a, idx) => ({
              organizationId: orgId,
              actionType: a.actionType,
              position: a.position ?? idx,
              config: a.config as Prisma.InputJsonValue,
            })),
          },
        },
        include: { triggers: true, conditions: true, actions: true },
      });

      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'AUTOMATION_RULE_CREATED',
          resourceType: 'AUTOMATION_RULE',
          resourceId: created.id,
          requestId: req.requestId,
        },
        tx
      );
      return created;
    });

    sendSuccess(res, 'Automation rule created', rule, 201);
  }
);

automationRouter.post(
  '/rules/:id/toggle',
  requirePermission('automation', 'manage'),
  async (req: Request, res: Response) => {
    const existing = await prisma.automationRule.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId },
    });
    if (!existing) throw new NotFoundError('Automation rule');

    const updated = await prisma.automationRule.update({
      where: { id: existing.id },
      data: { isActive: !existing.isActive },
    });
    sendSuccess(res, 'Automation rule toggled', updated);
  }
);

automationRouter.post(
  '/rules/:id/execute',
  requirePermission('automation', 'manage'),
  async (req: Request, res: Response) => {
    const rule = await prisma.automationRule.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId },
      include: { triggers: true },
    });
    if (!rule) throw new NotFoundError('Automation rule');
    const eventType = rule.triggers[0]?.eventType ?? AutomationTriggerType.LEAD_CREATED;
    const entityId = String(req.body?.entityId || '');
    if (!entityId) throw new ValidationError('entityId is required for manual trigger');

    const result = await executeRuleForEvent(rule.id, {
      organizationId: req.auth!.organizationId,
      eventType,
      entityType: String(req.body?.entityType || 'LEAD'),
      entityId,
      actorId: req.auth!.userId,
      data: (req.body?.data as Record<string, unknown>) || {},
    });
    sendSuccess(res, 'Automation rule executed', result);
  }
);

automationRouter.get('/executions', requirePermission('automation', 'read'), async (req: Request, res: Response) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
  const where = {
    organizationId: req.auth!.organizationId,
    ...(req.query.status ? { status: req.query.status as AutomationExecutionStatus } : {}),
    ...(req.query.ruleId ? { ruleId: String(req.query.ruleId) } : {}),
  };

  const [items, total] = await Promise.all([
    prisma.automationExecution.findMany({
      where,
      include: {
        rule: { select: { id: true, name: true } },
        logs: { orderBy: { createdAt: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.automationExecution.count({ where }),
  ]);

  sendSuccess(res, 'Automation executions retrieved', items, 200, buildPaginationMeta(page, limit, total));
});

automationRouter.post(
  '/executions/:id/retry',
  requirePermission('automation', 'manage'),
  async (req: Request, res: Response) => {
    const execution = await prisma.automationExecution.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId },
    });
    if (!execution) throw new NotFoundError('Automation execution');

    const result = await executeRuleForEvent(
      execution.ruleId,
      {
        organizationId: execution.organizationId,
        eventType: execution.eventType,
        entityType: execution.entityType,
        entityId: execution.entityId,
        correlationId: execution.correlationId,
        depth: execution.depth,
        originChain: Array.isArray(execution.originChain) ? (execution.originChain as string[]) : [],
        data: (req.body?.data as Record<string, unknown>) || {},
      },
      execution.id
    );
    sendSuccess(res, 'Automation execution retried', result);
  }
);
