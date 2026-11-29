import { Router, type Request, type Response } from 'express';
import {
  ActivityType,
  LeadStatus,
  OpportunityStatus,
  OpportunityTeamRole,
  Prisma,
  ShareAccessLevel,
} from '@prisma/client';
import {
  assignLeadSchema,
  convertLeadSchema,
  createLeadSchema,
  normalizeCompanyName,
  normalizeDomain,
  normalizeEmail,
  normalizePhone,
  paginationQuerySchema,
  updateLeadSchema,
} from '@clientsphere/validation';
import { ERROR_CODES } from '@clientsphere/api-contracts';
import { prisma } from '../../database/prisma.js';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import { assertLeadAccess, isPrivilegedOrgRole } from '../../middleware/authorize-resource.js';
import { validate } from '../../middleware/validate.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';
import { intelligenceClient } from '../../utils/intelligence-client.js';
import { buildPaginationMeta, sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../audit/service.js';
import { dispatchAutomationEvent } from '../automation/routes.js';

export const leadsRouter = Router();
leadsRouter.use(authenticate, resolveTenant);

async function computeScoreSafely(leadInput: {
  id?: string;
  firstName: string;
  lastName: string;
  email?: string | null;
  companyName?: string | null;
  jobTitle?: string | null;
  industry?: string | null;
  companySize?: string | null;
  source?: string | null;
  status?: string | null;
}) {
  try {
    const res = await intelligenceClient.post<unknown, { results: Array<{ score: number; category: string; factors: unknown[]; explanation: string }> }>(
      '/api/v1/scoring/leads',
      {
        leads: [
          {
            id: leadInput.id,
            first_name: leadInput.firstName,
            last_name: leadInput.lastName,
            email: leadInput.email,
            company_name: leadInput.companyName,
            job_title: leadInput.jobTitle,
            industry: leadInput.industry,
            company_size: leadInput.companySize,
            source: leadInput.source,
            status: leadInput.status,
          },
        ],
      },
      { retries: 1 }
    );
    return res.results[0] ?? null;
  } catch {
    // Deterministic baseline score fallback when Python intelligence service is temporarily offline
    let score = 20;
    const factors: Array<{ factor: string; points: number; reason: string }> = [];
    if (leadInput.email && !leadInput.email.endsWith('@gmail.com')) {
      score += 20;
      factors.push({ factor: 'email_validity', points: 20, reason: 'Corporate email domain' });
    }
    if (/vp|chief|director|head/i.test(leadInput.jobTitle ?? '')) {
      score += 25;
      factors.push({ factor: 'job_title', points: 25, reason: 'Senior decision maker title' });
    }
    const category = score >= 75 ? 'HOT' : score >= 45 ? 'WARM' : 'COLD';
    return {
      score,
      category,
      factors,
      explanation: `Fallback baseline score ${score}/100 (${category}).`,
    };
  }
}

leadsRouter.get(
  '/',
  requirePermission('leads', 'read'),
  validate({ query: paginationQuerySchema }),
  async (req: Request, res: Response) => {
    const { page, limit, search, sortBy, sortOrder } = req.query as unknown as {
      page: number;
      limit: number;
      search?: string;
      sortBy?: string;
      sortOrder: 'asc' | 'desc';
    };

    const status = req.query.status as LeadStatus | undefined;
    const ownerId = typeof req.query.ownerId === 'string' ? req.query.ownerId : undefined;
    const orgId = req.auth!.organizationId;

    const accessFilter: Prisma.LeadWhereInput =
      isPrivilegedOrgRole(req.auth!) || req.auth!.roles.includes('MARKETING_USER')
        ? {}
        : { ownerId: req.auth!.userId };

    const where: Prisma.LeadWhereInput = {
      organizationId: orgId,
      deletedAt: null,
      ...accessFilter,
      ...(status ? { status } : {}),
      ...(ownerId ? { ownerId } : {}),
      ...(search
        ? {
            OR: [
              { firstName: { contains: search, mode: 'insensitive' } },
              { lastName: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
              { companyName: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const allowedSort = new Set(['createdAt', 'score', 'firstName', 'status']);
    const orderField = sortBy && allowedSort.has(sortBy) ? sortBy : 'createdAt';

    const [items, total] = await Promise.all([
      prisma.lead.findMany({
        where,
        include: { owner: { select: { id: true, firstName: true, lastName: true, email: true } } },
        orderBy: { [orderField]: sortOrder },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.lead.count({ where }),
    ]);

    sendSuccess(res, 'Leads retrieved successfully', items, 200, buildPaginationMeta(page, limit, total));
  }
);

leadsRouter.post(
  '/',
  requirePermission('leads', 'create'),
  validate({ body: createLeadSchema }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const normEmail = normalizeEmail(req.body.email);
    const normPhone = normalizePhone(req.body.phone);

    if (normEmail) {
      const dup = await prisma.lead.findFirst({
        where: { organizationId: orgId, normalizedEmail: normEmail, deletedAt: null },
      });
      if (dup) {
        throw new ConflictError(`Lead with email ${normEmail} already exists`, ERROR_CODES.DUPLICATE_RECORD);
      }
    }

    const scoreResult = await computeScoreSafely({
      firstName: req.body.firstName,
      lastName: req.body.lastName,
      email: normEmail,
      companyName: req.body.companyName,
      jobTitle: req.body.jobTitle,
      industry: req.body.industry,
      companySize: req.body.companySize,
      source: req.body.source,
      status: req.body.status,
    });

    const lead = await prisma.$transaction(async (tx) => {
      const created = await tx.lead.create({
        data: {
          organizationId: orgId,
          ownerId: req.body.ownerId || req.auth!.userId,
          firstName: req.body.firstName,
          lastName: req.body.lastName,
          email: normEmail,
          normalizedEmail: normEmail,
          phone: req.body.phone || null,
          normalizedPhone: normPhone,
          companyName: req.body.companyName || null,
          jobTitle: req.body.jobTitle || null,
          industry: req.body.industry || null,
          companySize: req.body.companySize || null,
          source: req.body.source || 'MANUAL',
          status: req.body.status || LeadStatus.NEW,
          notes: req.body.notes || null,
          score: scoreResult?.score ?? 0,
          scoreCategory: scoreResult?.category ?? 'COLD',
        },
      });

      if (scoreResult) {
        await tx.leadScore.create({
          data: {
            organizationId: orgId,
            leadId: created.id,
            score: scoreResult.score,
            category: scoreResult.category,
            factors: scoreResult.factors as Prisma.InputJsonValue,
            explanation: scoreResult.explanation,
          },
        });
      }

      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'LEAD_CREATED',
          resourceType: 'LEAD',
          resourceId: created.id,
          requestId: req.requestId,
        },
        tx
      );

      return created;
    });

    void dispatchAutomationEvent({
      organizationId: orgId,
      eventType: 'LEAD_CREATED',
      entityType: 'LEAD',
      entityId: lead.id,
      actorId: req.auth!.userId,
      data: lead as unknown as Record<string, unknown>,
    });

    sendSuccess(res, 'Lead created successfully', lead, 201);
  }
);

leadsRouter.get('/:id', requirePermission('leads', 'read'), async (req: Request, res: Response) => {
  await assertLeadAccess(req.auth!, String(req.params.id), 'READ');
  const lead = await prisma.lead.findFirst({
    where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
    include: {
      owner: { select: { id: true, firstName: true, lastName: true, email: true } },
      leadScores: { orderBy: { computedAt: 'desc' }, take: 5 },
      leadContacts: { include: { contact: true } },
      leadCompanies: { include: { company: true } },
      activityAssociations: {
        include: { activity: { include: { actor: { select: { id: true, firstName: true, lastName: true } } } } },
        orderBy: { createdAt: 'desc' },
      },
    },
  });
  if (!lead) throw new NotFoundError('Lead');
  sendSuccess(res, 'Lead retrieved successfully', lead);
});

leadsRouter.patch(
  '/:id',
  requirePermission('leads', 'update'),
  validate({ body: updateLeadSchema }),
  async (req: Request, res: Response) => {
    const existing = await assertLeadAccess(req.auth!, String(req.params.id), 'WRITE');
    const orgId = req.auth!.organizationId;
    const expectedVersion = req.body.version ?? existing.version;

    const normEmail = req.body.email !== undefined ? normalizeEmail(req.body.email) : existing.normalizedEmail;
    const normPhone = req.body.phone !== undefined ? normalizePhone(req.body.phone) : existing.normalizedPhone;

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.lead.updateMany({
        where: { id: existing.id, organizationId: orgId, version: expectedVersion, deletedAt: null },
        data: {
          ...(req.body.firstName !== undefined ? { firstName: req.body.firstName } : {}),
          ...(req.body.lastName !== undefined ? { lastName: req.body.lastName } : {}),
          ...(req.body.email !== undefined ? { email: normEmail, normalizedEmail: normEmail } : {}),
          ...(req.body.phone !== undefined ? { phone: req.body.phone || null, normalizedPhone: normPhone } : {}),
          ...(req.body.companyName !== undefined ? { companyName: req.body.companyName || null } : {}),
          ...(req.body.jobTitle !== undefined ? { jobTitle: req.body.jobTitle || null } : {}),
          ...(req.body.industry !== undefined ? { industry: req.body.industry || null } : {}),
          ...(req.body.companySize !== undefined ? { companySize: req.body.companySize || null } : {}),
          ...(req.body.source !== undefined ? { source: req.body.source } : {}),
          ...(req.body.status !== undefined ? { status: req.body.status } : {}),
          ...(req.body.notes !== undefined ? { notes: req.body.notes } : {}),
          version: { increment: 1 },
        },
      });

      if (result.count === 0) {
        throw new ConflictError('Lead was modified concurrently; refresh and retry');
      }

      const fresh = await tx.lead.findUniqueOrThrow({ where: { id: existing.id } });
      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'LEAD_UPDATED',
          resourceType: 'LEAD',
          resourceId: existing.id,
          requestId: req.requestId,
          changes: { previousStatus: existing.status, newStatus: fresh.status },
        },
        tx
      );
      return fresh;
    });

    if (req.body.status && req.body.status !== existing.status) {
      void dispatchAutomationEvent({
        organizationId: orgId,
        eventType: 'LEAD_STATUS_CHANGED',
        entityType: 'LEAD',
        entityId: updated.id,
        actorId: req.auth!.userId,
        data: updated as unknown as Record<string, unknown>,
      });
    }

    sendSuccess(res, 'Lead updated successfully', updated);
  }
);

leadsRouter.delete('/:id', requirePermission('leads', 'delete'), async (req: Request, res: Response) => {
  const existing = await assertLeadAccess(req.auth!, String(req.params.id), 'WRITE');
  await prisma.$transaction(async (tx) => {
    await tx.lead.update({
      where: { id: existing.id },
      data: { deletedAt: new Date(), version: { increment: 1 } },
    });
    await recordAudit(
      {
        organizationId: req.auth!.organizationId,
        actorId: req.auth!.userId,
        action: 'LEAD_DELETED',
        resourceType: 'LEAD',
        resourceId: existing.id,
        requestId: req.requestId,
      },
      tx
    );
  });
  sendSuccess(res, 'Lead deleted successfully', null);
});

leadsRouter.post(
  '/:id/assign',
  requirePermission('leads', 'assign'),
  validate({ body: assignLeadSchema }),
  async (req: Request, res: Response) => {
    const existing = await assertLeadAccess(req.auth!, String(req.params.id), 'WRITE');
    const orgId = req.auth!.organizationId;

    const targetOwner = await prisma.user.findFirst({
      where: { id: req.body.ownerId, organizationId: orgId, status: 'ACTIVE' },
    });
    if (!targetOwner) throw new NotFoundError('Target assignee user');

    const updated = await prisma.$transaction(async (tx) => {
      const lead = await tx.lead.update({
        where: { id: existing.id },
        data: { ownerId: targetOwner.id, version: { increment: 1 } },
      });
      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'LEAD_ASSIGNED',
          resourceType: 'LEAD',
          resourceId: existing.id,
          requestId: req.requestId,
          changes: { previousOwnerId: existing.ownerId, newOwnerId: targetOwner.id },
        },
        tx
      );
      return lead;
    });

    void dispatchAutomationEvent({
      organizationId: orgId,
      eventType: 'LEAD_ASSIGNED',
      entityType: 'LEAD',
      entityId: updated.id,
      actorId: req.auth!.userId,
      data: updated as unknown as Record<string, unknown>,
    });

    sendSuccess(res, 'Lead assigned successfully', updated);
  }
);

leadsRouter.post(
  '/:id/convert',
  requirePermission('leads', 'convert'),
  validate({ body: convertLeadSchema }),
  async (req: Request, res: Response) => {
    const lead = await assertLeadAccess(req.auth!, String(req.params.id), 'WRITE');
    const orgId = req.auth!.organizationId;
    if (lead.status === LeadStatus.CONVERTED) {
      throw new ConflictError('Lead has already been converted');
    }

    const conversion = await prisma.$transaction(async (tx) => {
      let company = null;
      if (lead.companyName) {
        const normName = normalizeCompanyName(lead.companyName);
        const domainFromEmail = lead.normalizedEmail?.split('@')[1] ?? null;
        const normDomain = normalizeDomain(domainFromEmail);
        company = await tx.company.findFirst({
          where: {
            organizationId: orgId,
            deletedAt: null,
            OR: [
              ...(normDomain ? [{ normalizedDomain: normDomain }] : []),
              { normalizedName: normName },
            ],
          },
        });
        if (!company) {
          company = await tx.company.create({
            data: {
              organizationId: orgId,
              ownerId: lead.ownerId,
              name: lead.companyName,
              normalizedName: normName || lead.companyName.toLowerCase(),
              domain: normDomain,
              normalizedDomain: normDomain,
              industry: lead.industry,
            },
          });
        }
        await tx.leadCompany.upsert({
          where: { leadId_companyId: { leadId: lead.id, companyId: company.id } },
          update: {},
          create: { organizationId: orgId, leadId: lead.id, companyId: company.id },
        });
      }

      let contact = lead.normalizedEmail
        ? await tx.contact.findFirst({
            where: { organizationId: orgId, normalizedEmail: lead.normalizedEmail, deletedAt: null },
          })
        : null;

      if (!contact) {
        contact = await tx.contact.create({
          data: {
            organizationId: orgId,
            ownerId: lead.ownerId,
            firstName: lead.firstName,
            lastName: lead.lastName,
            email: lead.email,
            normalizedEmail: lead.normalizedEmail,
            phone: lead.phone,
            normalizedPhone: lead.normalizedPhone,
            jobTitle: lead.jobTitle,
          },
        });
      }

      await tx.leadContact.upsert({
        where: { leadId_contactId: { leadId: lead.id, contactId: contact.id } },
        update: {},
        create: { organizationId: orgId, leadId: lead.id, contactId: contact.id },
      });

      if (company) {
        await tx.contactCompany.upsert({
          where: { contactId_companyId: { contactId: contact.id, companyId: company.id } },
          update: {},
          create: {
            organizationId: orgId,
            contactId: contact.id,
            companyId: company.id,
            title: lead.jobTitle,
            isPrimary: true,
          },
        });
      }

      let opportunity = null;
      if (req.body.createOpportunity) {
        const pipeline = req.body.pipelineId
          ? await tx.pipeline.findFirst({
              where: { id: req.body.pipelineId, organizationId: orgId },
              include: { stages: { orderBy: { position: 'asc' } } },
            })
          : await tx.pipeline.findFirst({
              where: { organizationId: orgId, isDefault: true },
              include: { stages: { orderBy: { position: 'asc' } } },
            });

        if (pipeline && pipeline.stages.length > 0) {
          const stage =
            (req.body.stageId
              ? pipeline.stages.find((s) => s.id === req.body.stageId)
              : pipeline.stages[0]) ?? pipeline.stages[0]!;

          opportunity = await tx.opportunity.create({
            data: {
              organizationId: orgId,
              ownerId: lead.ownerId,
              pipelineId: pipeline.id,
              stageId: stage.id,
              name:
                req.body.opportunityName ||
                `${lead.companyName || `${lead.firstName} ${lead.lastName}`} – New Opportunity`,
              amount: req.body.opportunityAmount ?? 25000,
              probability: stage.probability,
              status: OpportunityStatus.OPEN,
              expectedCloseDate: req.body.expectedCloseDate
                ? new Date(req.body.expectedCloseDate)
                : new Date(Date.now() + 30 * 86_400_000),
              source: lead.source,
            },
          });

          await tx.opportunityContact.create({
            data: {
              organizationId: orgId,
              opportunityId: opportunity.id,
              contactId: contact.id,
              role: 'Primary Contact',
              isPrimary: true,
            },
          });

          if (company) {
            await tx.opportunityCompany.create({
              data: {
                organizationId: orgId,
                opportunityId: opportunity.id,
                companyId: company.id,
                isPrimary: true,
              },
            });
          }

          await tx.opportunityTeamMember.create({
            data: {
              organizationId: orgId,
              opportunityId: opportunity.id,
              userId: lead.ownerId,
              teamRole: OpportunityTeamRole.LEAD_REP,
              accessLevel: ShareAccessLevel.WRITE,
            },
          });
        }
      }

      const updatedLead = await tx.lead.update({
        where: { id: lead.id },
        data: { status: LeadStatus.CONVERTED, convertedAt: new Date(), version: { increment: 1 } },
      });

      const act = await tx.activity.create({
        data: {
          organizationId: orgId,
          actorId: req.auth!.userId,
          type: ActivityType.SYSTEM,
          subject: `Lead ${lead.firstName} ${lead.lastName} converted`,
          completedAt: new Date(),
        },
      });
      await tx.activityAssociation.create({
        data: {
          organizationId: orgId,
          activityId: act.id,
          leadId: lead.id,
          contactId: contact.id,
          companyId: company?.id ?? null,
          opportunityId: opportunity?.id ?? null,
        },
      });

      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'LEAD_CONVERTED',
          resourceType: 'LEAD',
          resourceId: lead.id,
          requestId: req.requestId,
          changes: { contactId: contact.id, companyId: company?.id, opportunityId: opportunity?.id },
        },
        tx
      );

      return { lead: updatedLead, contact, company, opportunity };
    });

    sendSuccess(res, 'Lead converted successfully', conversion);
  }
);

leadsRouter.get('/:id/activities', requirePermission('leads', 'read'), async (req: Request, res: Response) => {
  await assertLeadAccess(req.auth!, String(req.params.id), 'READ');
  const activities = await prisma.activityAssociation.findMany({
    where: { organizationId: req.auth!.organizationId, leadId: String(req.params.id) },
    include: {
      activity: { include: { actor: { select: { id: true, firstName: true, lastName: true } } } },
    },
    orderBy: { createdAt: 'desc' },
  });
  sendSuccess(res, 'Lead activities retrieved', activities.map((a) => a.activity));
});
