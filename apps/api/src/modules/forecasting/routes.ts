import { Router, type Request, type Response } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../database/prisma.js';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { intelligenceClient } from '../../utils/intelligence-client.js';
import { sendSuccess } from '../../utils/response.js';

export const forecastingRouter = Router();
forecastingRouter.use(authenticate, resolveTenant, requirePermission('analytics', 'read'));

forecastingRouter.get('/', async (req: Request, res: Response) => {
  const orgId = req.auth!.organizationId;
  const periodId = typeof req.query.periodId === 'string' ? req.query.periodId : undefined;

  const [periods, opportunities, targets] = await Promise.all([
    prisma.forecastPeriod.findMany({ where: { organizationId: orgId }, orderBy: { startDate: 'desc' } }),
    prisma.opportunity.findMany({
      where: { organizationId: orgId, deletedAt: null },
      include: { stage: true, owner: { select: { id: true, firstName: true, lastName: true } } },
    }),
    prisma.salesTarget.findMany({
      where: { organizationId: orgId, ...(periodId ? { forecastPeriodId: periodId } : {}) },
    }),
  ]);

  const activePeriod = periods.find((p) => p.id === periodId) ?? periods[0];
  const targetAmount = targets.reduce((sum, t) => sum + Number(t.targetAmount), 0);

  const forecast = await intelligenceClient.post('/api/v1/analytics/forecast', {
    period_name: activePeriod?.name ?? 'Current Pipeline',
    target_amount: targetAmount,
    opportunities: opportunities.map((o) => ({
      id: o.id,
      name: o.name,
      stage_id: o.stageId,
      stage_name: o.stage.name,
      amount: Number(o.amount),
      probability: o.probability,
      status: o.status,
      owner_id: o.ownerId,
      owner_name: `${o.owner.firstName} ${o.owner.lastName}`,
    })),
  });

  sendSuccess(res, 'Revenue forecast computed', {
    periods,
    activePeriod,
    forecast,
  });
});

forecastingRouter.post(
  '/periods',
  requirePermission('organization', 'manage'),
  validate({
    body: z.object({
      name: z.string().min(2).max(80),
      startDate: z.string(),
      endDate: z.string(),
    }),
  }),
  async (req: Request, res: Response) => {
    const period = await prisma.forecastPeriod.create({
      data: {
        organizationId: req.auth!.organizationId,
        name: req.body.name,
        startDate: new Date(req.body.startDate),
        endDate: new Date(req.body.endDate),
      },
    });
    sendSuccess(res, 'Forecast period created', period, 201);
  }
);

forecastingRouter.post(
  '/targets',
  requirePermission('organization', 'manage'),
  validate({
    body: z.object({
      forecastPeriodId: z.string().min(1),
      teamId: z.string().optional(),
      userId: z.string().optional(),
      targetAmount: z.coerce.number().positive(),
    }),
  }),
  async (req: Request, res: Response) => {
    const target = await prisma.salesTarget.create({
      data: {
        organizationId: req.auth!.organizationId,
        forecastPeriodId: req.body.forecastPeriodId,
        teamId: req.body.teamId || null,
        userId: req.body.userId || null,
        targetAmount: req.body.targetAmount,
      },
    });
    sendSuccess(res, 'Sales target created', target, 201);
  }
);

forecastingRouter.post(
  '/snapshots',
  requirePermission('analytics', 'read'),
  validate({
    body: z.object({
      forecastPeriodId: z.string().min(1),
      metrics: z.record(z.unknown()),
    }),
  }),
  async (req: Request, res: Response) => {
    const snapshot = await prisma.forecastSnapshot.create({
      data: {
        organizationId: req.auth!.organizationId,
        forecastPeriodId: req.body.forecastPeriodId,
        metrics: req.body.metrics as Prisma.InputJsonValue,
      },
    });
    sendSuccess(res, 'Forecast snapshot saved', snapshot, 201);
  }
);
