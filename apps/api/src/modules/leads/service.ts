import {
  ActivityType,
  LeadStatus,
  OpportunityStatus,
  OpportunityTeamRole,
  Prisma,
  ShareAccessLevel,
} from '@prisma/client';
import { z } from 'zod';
import {
  assignLeadSchema,
  convertLeadSchema,
  createLeadSchema,
  normalizeCompanyName,
  normalizeDomain,
  normalizeEmail,
  normalizePhone,
  updateLeadSchema,
} from '@clientsphere/validation';
import { ERROR_CODES } from '@clientsphere/api-contracts';
import { prisma } from '../../database/prisma.js';
import type { AuthContext } from '../../middleware/auth.js';
import { assertLeadAccess, isPrivilegedOrgRole } from '../../middleware/authorize-resource.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';
import { intelligenceClient } from '../../utils/intelligence-client.js';
import { recordAudit } from '../audit/service.js';
import { dispatchAutomationEvent } from '../automation/routes.js';
import { leadsRepository } from './repository.js';

export async function computeLeadScoreSafely(leadInput: {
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
    const res = await intelligenceClient.post<
      unknown,
      { results: Array<{ score: number; category: string; factors: unknown[]; explanation: string }> }
    >(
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

export class LeadsService {
  async list(
    auth: AuthContext,
    query: {
      page: number;
      limit: number;
      search?: string;
      sortBy?: string;
      sortOrder: 'asc' | 'desc';
      status?: LeadStatus;
      ownerId?: string;
    }
  ) {
    const canViewOrg = isPrivilegedOrgRole(auth) || auth.roles.includes('MARKETING_USER');
    const accessFilter: Prisma.LeadWhereInput = canViewOrg ? {} : { ownerId: auth.userId };

    const where: Prisma.LeadWhereInput = {
      organizationId: auth.organizationId,
      deletedAt: null,
      ...accessFilter,
      ...(query.status ? { status: query.status } : {}),
      ...(query.ownerId ? { ownerId: query.ownerId } : {}),
      ...(query.search
        ? {
            OR: [
              { firstName: { contains: query.search, mode: 'insensitive' } },
              { lastName: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
              { companyName: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const allowedSort = new Set(['createdAt', 'score', 'firstName', 'status']);
    const orderField = query.sortBy && allowedSort.has(query.sortBy) ? query.sortBy : 'createdAt';

    return leadsRepository.list({
      where,
      orderBy: { [orderField]: query.sortOrder },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    });
  }

  async create(auth: AuthContext, body: z.infer<typeof createLeadSchema>, requestId?: string) {
    const orgId = auth.organizationId;
    const normEmail = normalizeEmail(body.email);
    const normPhone = normalizePhone(body.phone);

    if (normEmail) {
      const dup = await leadsRepository.findByNormalizedEmail(orgId, normEmail);
      if (dup) {
        throw new ConflictError(`Lead with email ${normEmail} already exists`, ERROR_CODES.DUPLICATE_RECORD);
      }
    }

    const scoreResult = await computeLeadScoreSafely({
      firstName: body.firstName,
      lastName: body.lastName,
      email: normEmail,
      companyName: body.companyName,
      jobTitle: body.jobTitle,
      industry: body.industry,
      companySize: body.companySize,
      source: body.source,
      status: body.status,
    });

    const lead = await prisma.$transaction(async (tx) => {
      const created = await tx.lead.create({
        data: {
          organizationId: orgId,
          ownerId: body.ownerId || auth.userId,
          firstName: body.firstName,
          lastName: body.lastName,
          email: normEmail,
          normalizedEmail: normEmail,
          phone: body.phone || null,
          normalizedPhone: normPhone,
          companyName: body.companyName || null,
          jobTitle: body.jobTitle || null,
          industry: body.industry || null,
          companySize: body.companySize || null,
          source: body.source || 'MANUAL',
          status: body.status || LeadStatus.NEW,
          notes: body.notes || null,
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
          actorId: auth.userId,
          action: 'LEAD_CREATED',
          resourceType: 'LEAD',
          resourceId: created.id,
          requestId,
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
      actorId: auth.userId,
      data: lead as unknown as Record<string, unknown>,
    });

    return lead;
  }

  async getById(auth: AuthContext, id: string) {
    await assertLeadAccess(auth, id, 'READ');
    const lead = await leadsRepository.findDetail(id, auth.organizationId);
    if (!lead) throw new NotFoundError('Lead');
    return lead;
  }

  async update(auth: AuthContext, id: string, body: z.infer<typeof updateLeadSchema>, requestId?: string) {
    const existing = await assertLeadAccess(auth, id, 'WRITE');
    const orgId = auth.organizationId;
    const expectedVersion = body.version ?? existing.version;

    const normEmail = body.email !== undefined ? normalizeEmail(body.email) : existing.normalizedEmail;
    const normPhone = body.phone !== undefined ? normalizePhone(body.phone) : existing.normalizedPhone;

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.lead.updateMany({
        where: { id: existing.id, organizationId: orgId, version: expectedVersion, deletedAt: null },
        data: {
          ...(body.firstName !== undefined ? { firstName: body.firstName } : {}),
          ...(body.lastName !== undefined ? { lastName: body.lastName } : {}),
          ...(body.email !== undefined ? { email: normEmail, normalizedEmail: normEmail } : {}),
          ...(body.phone !== undefined ? { phone: body.phone || null, normalizedPhone: normPhone } : {}),
          ...(body.companyName !== undefined ? { companyName: body.companyName || null } : {}),
          ...(body.jobTitle !== undefined ? { jobTitle: body.jobTitle || null } : {}),
          ...(body.industry !== undefined ? { industry: body.industry || null } : {}),
          ...(body.companySize !== undefined ? { companySize: body.companySize || null } : {}),
          ...(body.source !== undefined ? { source: body.source } : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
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
          actorId: auth.userId,
          action: 'LEAD_UPDATED',
          resourceType: 'LEAD',
          resourceId: existing.id,
          requestId,
          changes: { previousStatus: existing.status, newStatus: fresh.status },
        },
        tx
      );
      return fresh;
    });

    if (body.status && body.status !== existing.status) {
      void dispatchAutomationEvent({
        organizationId: orgId,
        eventType: 'LEAD_STATUS_CHANGED',
        entityType: 'LEAD',
        entityId: updated.id,
        actorId: auth.userId,
        data: updated as unknown as Record<string, unknown>,
      });
    }

    return updated;
  }

  async remove(auth: AuthContext, id: string, requestId?: string) {
    const existing = await assertLeadAccess(auth, id, 'WRITE');
    await prisma.$transaction(async (tx) => {
      await tx.lead.update({
        where: { id: existing.id },
        data: { deletedAt: new Date(), version: { increment: 1 } },
      });
      await recordAudit(
        {
          organizationId: auth.organizationId,
          actorId: auth.userId,
          action: 'LEAD_DELETED',
          resourceType: 'LEAD',
          resourceId: existing.id,
          requestId,
        },
        tx
      );
    });
  }

  async assign(auth: AuthContext, id: string, ownerId: z.infer<typeof assignLeadSchema>['ownerId'], requestId?: string) {
    const existing = await assertLeadAccess(auth, id, 'WRITE');
    const orgId = auth.organizationId;

    const targetOwner = await leadsRepository.findActiveUserInOrg(ownerId, orgId);
    if (!targetOwner) throw new NotFoundError('Target assignee user');

    const updated = await prisma.$transaction(async (tx) => {
      const lead = await tx.lead.update({
        where: { id: existing.id },
        data: { ownerId: targetOwner.id, version: { increment: 1 } },
      });
      await recordAudit(
        {
          organizationId: orgId,
          actorId: auth.userId,
          action: 'LEAD_ASSIGNED',
          resourceType: 'LEAD',
          resourceId: existing.id,
          requestId,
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
      actorId: auth.userId,
      data: updated as unknown as Record<string, unknown>,
    });

    return updated;
  }

  async convert(auth: AuthContext, id: string, body: z.infer<typeof convertLeadSchema>, requestId?: string) {
    const lead = await assertLeadAccess(auth, id, 'WRITE');
    const orgId = auth.organizationId;
    if (lead.status === LeadStatus.CONVERTED) {
      throw new ConflictError('Lead has already been converted');
    }

    return prisma.$transaction(async (tx) => {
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
      if (body.createOpportunity) {
        const pipeline = body.pipelineId
          ? await tx.pipeline.findFirst({
              where: { id: body.pipelineId, organizationId: orgId },
              include: { stages: { orderBy: { position: 'asc' } } },
            })
          : await tx.pipeline.findFirst({
              where: { organizationId: orgId, isDefault: true },
              include: { stages: { orderBy: { position: 'asc' } } },
            });

        if (pipeline && pipeline.stages.length > 0) {
          const stage =
            (body.stageId ? pipeline.stages.find((s) => s.id === body.stageId) : pipeline.stages[0]) ??
            pipeline.stages[0]!;

          opportunity = await tx.opportunity.create({
            data: {
              organizationId: orgId,
              ownerId: lead.ownerId,
              pipelineId: pipeline.id,
              stageId: stage.id,
              name:
                body.opportunityName ||
                `${lead.companyName || `${lead.firstName} ${lead.lastName}`} – New Opportunity`,
              amount: body.opportunityAmount ?? 25000,
              probability: stage.probability,
              status: OpportunityStatus.OPEN,
              expectedCloseDate: body.expectedCloseDate
                ? new Date(body.expectedCloseDate)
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
          actorId: auth.userId,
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
          actorId: auth.userId,
          action: 'LEAD_CONVERTED',
          resourceType: 'LEAD',
          resourceId: lead.id,
          requestId,
          changes: { contactId: contact.id, companyId: company?.id, opportunityId: opportunity?.id },
        },
        tx
      );

      return { lead: updatedLead, contact, company, opportunity };
    });
  }

  async getActivities(auth: AuthContext, id: string) {
    await assertLeadAccess(auth, id, 'READ');
    const items = await leadsRepository.listActivities(id, auth.organizationId);
    return items.map((a) => a.activity);
  }
}

export const leadsService = new LeadsService();
