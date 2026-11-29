import { Router, type Request, type Response } from 'express';
import { OpportunityStatus, LeadStatus } from '@prisma/client';
import { prisma } from '../../database/prisma.js';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import { intelligenceClient } from '../../utils/intelligence-client.js';
import { sendSuccess } from '../../utils/response.js';

export const analyticsRouter = Router();
analyticsRouter.use(authenticate, resolveTenant, requirePermission('analytics', 'read'));

async function getTenantAnalyticsSnapshot(organizationId: string) {
  const [pipeline, opportunities] = await Promise.all([
    prisma.pipeline.findFirst({
      where: { organizationId, isDefault: true },
      include: { stages: { orderBy: { position: 'asc' } } },
    }),
    prisma.opportunity.findMany({
      where: { organizationId, deletedAt: null },
      include: {
        stage: true,
        owner: { select: { id: true, firstName: true, lastName: true } },
      },
    }),
  ]);

  const stages = (pipeline?.stages ?? []).map((s) => ({
    id: s.id,
    name: s.name,
    position: s.position,
    probability: s.probability,
    is_won: s.isWon,
    is_lost: s.isLost,
  }));

  const oppsInput = opportunities.map((o) => {
    const daysOpen = Math.max(1, Math.round((Date.now() - o.createdAt.getTime()) / 86_400_000));
    const cycleDays = o.closedAt
      ? Math.max(1, Math.round((o.closedAt.getTime() - o.createdAt.getTime()) / 86_400_000))
      : daysOpen;
    return {
      id: o.id,
      name: o.name,
      stage_id: o.stageId,
      stage_name: o.stage.name,
      amount: Number(o.amount),
      probability: o.probability,
      status: o.status,
      owner_id: o.ownerId,
      owner_name: `${o.owner.firstName} ${o.owner.lastName}`,
      created_days_ago: daysOpen,
      cycle_days: cycleDays,
    };
  });

  return { stages, oppsInput, opportunities };
}

analyticsRouter.get('/dashboard', async (req: Request, res: Response) => {
  const orgId = req.auth!.organizationId;

  const [
    totalLeads,
    qualifiedLeads,
    totalContacts,
    totalCompanies,
    upcomingActivitiesCount,
    recentActivities,
    snapshot,
  ] = await Promise.all([
    prisma.lead.count({ where: { organizationId: orgId, deletedAt: null } }),
    prisma.lead.count({
      where: { organizationId: orgId, deletedAt: null, status: { in: [LeadStatus.QUALIFIED, LeadStatus.CONVERTED] } },
    }),
    prisma.contact.count({ where: { organizationId: orgId, deletedAt: null } }),
    prisma.company.count({ where: { organizationId: orgId, deletedAt: null } }),
    prisma.task.count({ where: { organizationId: orgId, status: { in: ['TODO', 'IN_PROGRESS', 'WAITING'] } } }),
    prisma.activity.findMany({
      where: { organizationId: orgId },
      include: { actor: { select: { firstName: true, lastName: true } } },
      orderBy: { occurredAt: 'desc' },
      take: 8,
    }),
    getTenantAnalyticsSnapshot(orgId),
  ]);

  const openOpps = snapshot.opportunities.filter((o) => o.status === OpportunityStatus.OPEN);
  const wonOpps = snapshot.opportunities.filter((o) => o.status === OpportunityStatus.WON);
  const lostOpps = snapshot.opportunities.filter((o) => o.status === OpportunityStatus.LOST);

  const pipelineValue = openOpps.reduce((sum, o) => sum + Number(o.amount), 0);
  const weightedPipelineValue = openOpps.reduce(
    (sum, o) => sum + Number(o.amount) * (o.probability / 100),
    0
  );
  const wonRevenue = wonOpps.reduce((sum, o) => sum + Number(o.amount), 0);
  const closedCount = wonOpps.length + lostOpps.length;
  const conversionRate = closedCount > 0 ? Math.round((wonOpps.length / closedCount) * 10000) / 100 : 0;

  let salesVelocity = 0;
  try {
    const vel = await intelligenceClient.post<unknown, { monthly_sales_velocity: number }>(
      '/api/v1/analytics/sales-velocity',
      { opportunities: snapshot.oppsInput, window_days: 90 },
      { retries: 0 }
    );
    salesVelocity = vel.monthly_sales_velocity;
  } catch {
    const avgDeal = openOpps.length ? pipelineValue / openOpps.length : 0;
    salesVelocity = Math.round(((openOpps.length * avgDeal * (conversionRate / 100 || 0.35)) / 30) * 30);
  }

  const stageMap = new Map<string, { stageName: string; count: number; value: number; weightedValue: number }>();
  for (const s of snapshot.stages) {
    stageMap.set(s.id, { stageName: s.name, count: 0, value: 0, weightedValue: 0 });
  }
  for (const o of snapshot.opportunities) {
    const entry = stageMap.get(o.stageId) ?? { stageName: o.stage.name, count: 0, value: 0, weightedValue: 0 };
    entry.count += 1;
    entry.value += Number(o.amount);
    entry.weightedValue += Number(o.amount) * (o.probability / 100);
    stageMap.set(o.stageId, entry);
  }

  sendSuccess(res, 'Dashboard metrics computed', {
    totalLeads,
    qualifiedLeads,
    totalContacts,
    totalCompanies,
    openOpportunities: openOpps.length,
    pipelineValue: Math.round(pipelineValue * 100) / 100,
    weightedPipelineValue: Math.round(weightedPipelineValue * 100) / 100,
    wonRevenue: Math.round(wonRevenue * 100) / 100,
    conversionRate,
    salesVelocity,
    upcomingActivitiesCount,
    recentActivities: recentActivities.map((a) => ({
      id: a.id,
      type: a.type,
      subject: a.subject,
      occurredAt: a.occurredAt.toISOString(),
      actorName: `${a.actor.firstName} ${a.actor.lastName}`,
    })),
    stageBreakdown: Array.from(stageMap.values()),
  });
});

analyticsRouter.get('/pipeline-conversion', async (req: Request, res: Response) => {
  const snapshot = await getTenantAnalyticsSnapshot(req.auth!.organizationId);
  const data = await intelligenceClient.post('/api/v1/analytics/pipeline-conversion', {
    stages: snapshot.stages,
    opportunities: snapshot.oppsInput,
  });
  sendSuccess(res, 'Pipeline conversion computed', data);
});

analyticsRouter.get('/sales-velocity', async (req: Request, res: Response) => {
  const snapshot = await getTenantAnalyticsSnapshot(req.auth!.organizationId);
  const windowDays = Math.min(730, Math.max(1, Number(req.query.windowDays || 90)));
  const data = await intelligenceClient.post('/api/v1/analytics/sales-velocity', {
    opportunities: snapshot.oppsInput,
    window_days: windowDays,
  });
  sendSuccess(res, 'Sales velocity computed', data);
});

analyticsRouter.get('/lead-priority', async (req: Request, res: Response) => {
  const leads = await prisma.lead.findMany({
    where: { organizationId: req.auth!.organizationId, deletedAt: null, status: { not: LeadStatus.CONVERTED } },
    take: 100,
  });
  const data = await intelligenceClient.post('/api/v1/analytics/lead-priority', {
    leads: leads.map((l) => ({
      id: l.id,
      first_name: l.firstName,
      last_name: l.lastName,
      email: l.email,
      company_name: l.companyName,
      job_title: l.jobTitle,
      industry: l.industry,
      company_size: l.companySize,
      source: l.source,
      status: l.status,
      created_at_days_ago: Math.max(0, Math.round((Date.now() - l.createdAt.getTime()) / 86_400_000)),
    })),
  });
  sendSuccess(res, 'Lead priority queue computed', data);
});

analyticsRouter.get('/rep-performance', async (req: Request, res: Response) => {
  const orgId = req.auth!.organizationId;
  const [users, opportunities, activities] = await Promise.all([
    prisma.user.findMany({
      where: { organizationId: orgId, status: 'ACTIVE' },
      select: { id: true, firstName: true, lastName: true, email: true, jobTitle: true },
    }),
    prisma.opportunity.findMany({
      where: { organizationId: orgId, deletedAt: null },
      select: { ownerId: true, status: true, amount: true, probability: true },
    }),
    prisma.activity.groupBy({
      by: ['actorId'],
      where: { organizationId: orgId },
      _count: { _all: true },
    }),
  ]);

  const actMap = new Map(activities.map((a) => [a.actorId, a._count._all]));
  const rows = users.map((u) => {
    const owned = opportunities.filter((o) => o.ownerId === u.id);
    const won = owned.filter((o) => o.status === OpportunityStatus.WON);
    const open = owned.filter((o) => o.status === OpportunityStatus.OPEN);
    return {
      userId: u.id,
      name: `${u.firstName} ${u.lastName}`,
      jobTitle: u.jobTitle,
      wonCount: won.length,
      wonRevenue: won.reduce((s, o) => s + Number(o.amount), 0),
      openCount: open.length,
      openPipeline: open.reduce((s, o) => s + Number(o.amount), 0),
      weightedPipeline: Math.round(
        open.reduce((s, o) => s + Number(o.amount) * (o.probability / 100), 0)
      ),
      activitiesLogged: actMap.get(u.id) ?? 0,
    };
  });

  sendSuccess(
    res,
    'Representative performance computed',
    rows.sort((a, b) => b.wonRevenue - a.wonRevenue || b.openPipeline - a.openPipeline)
  );
});
