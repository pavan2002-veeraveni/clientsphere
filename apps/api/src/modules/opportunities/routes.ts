import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  ActivityType,
  OpportunityStatus,
  OpportunityTeamRole,
  Prisma,
  ShareAccessLevel,
} from '@prisma/client';
import {
  createOpportunitySchema,
  moveOpportunityStageSchema,
  opportunityTeamMemberSchema,
  paginationQuerySchema,
  updateOpportunitySchema,
} from '@clientsphere/validation';
import { prisma } from '../../database/prisma.js';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import {
  applyOpportunityFieldRestrictions,
  assertOpportunityAccess,
  isPrivilegedOrgRole,
} from '../../middleware/authorize-resource.js';
import { validate } from '../../middleware/validate.js';
import { ConflictError, NotFoundError, ValidationError } from '../../utils/errors.js';
import { buildPaginationMeta, sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../audit/service.js';
import { dispatchAutomationEvent } from '../automation/routes.js';

export const opportunitiesRouter = Router();
opportunitiesRouter.use(authenticate, resolveTenant);

opportunitiesRouter.get(
  '/',
  requirePermission('opportunities', 'read'),
  validate({ query: paginationQuerySchema }),
  async (req: Request, res: Response) => {
    const { page, limit, search, sortOrder } = req.query as unknown as {
      page: number;
      limit: number;
      search?: string;
      sortOrder: 'asc' | 'desc';
    };
    const orgId = req.auth!.organizationId;
    const status = req.query.status as OpportunityStatus | undefined;
    const pipelineId = typeof req.query.pipelineId === 'string' ? req.query.pipelineId : undefined;

    const visibilityFilter: Prisma.OpportunityWhereInput =
      isPrivilegedOrgRole(req.auth!) || req.auth!.roles.includes('SUPPORT_USER')
        ? {}
        : {
            OR: [
              { ownerId: req.auth!.userId },
              { teamMembers: { some: { userId: req.auth!.userId } } },
            ],
          };

    const where: Prisma.OpportunityWhereInput = {
      organizationId: orgId,
      deletedAt: null,
      ...visibilityFilter,
      ...(status ? { status } : {}),
      ...(pipelineId ? { pipelineId } : {}),
      ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.opportunity.findMany({
        where,
        include: {
          owner: { select: { id: true, firstName: true, lastName: true, email: true } },
          stage: true,
          pipeline: { select: { id: true, name: true } },
          teamMembers: {
            include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } },
          },
          companies: { include: { company: { select: { id: true, name: true } } } },
          contacts: { include: { contact: { select: { id: true, firstName: true, lastName: true } } } },
        },
        orderBy: { createdAt: sortOrder },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.opportunity.count({ where }),
    ]);

    const masked = items.map((o) =>
      applyOpportunityFieldRestrictions(req.auth!, o as unknown as Record<string, unknown>)
    );
    sendSuccess(res, 'Opportunities retrieved', masked, 200, buildPaginationMeta(page, limit, total));
  }
);

opportunitiesRouter.post(
  '/',
  requirePermission('opportunities', 'create'),
  validate({ body: createOpportunitySchema }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const stage = await prisma.pipelineStage.findFirst({
      where: {
        id: req.body.stageId,
        pipelineId: req.body.pipelineId,
        organizationId: orgId,
      },
    });
    if (!stage) throw new ValidationError('Invalid pipeline or stage for organization');

    const status = stage.isWon
      ? OpportunityStatus.WON
      : stage.isLost
        ? OpportunityStatus.LOST
        : OpportunityStatus.OPEN;

    const opportunity = await prisma.$transaction(async (tx) => {
      const created = await tx.opportunity.create({
        data: {
          organizationId: orgId,
          ownerId: req.auth!.userId,
          pipelineId: req.body.pipelineId,
          stageId: stage.id,
          name: req.body.name,
          description: req.body.description || null,
          amount: req.body.amount,
          currency: req.body.currency || 'USD',
          probability: req.body.probability ?? stage.probability,
          expectedCloseDate: req.body.expectedCloseDate ? new Date(req.body.expectedCloseDate) : null,
          status,
          closedAt: status === OpportunityStatus.OPEN ? null : new Date(),
          source: req.body.source || null,
        },
      });

      await tx.opportunityTeamMember.create({
        data: {
          organizationId: orgId,
          opportunityId: created.id,
          userId: req.auth!.userId,
          teamRole: OpportunityTeamRole.LEAD_REP,
          accessLevel: ShareAccessLevel.WRITE,
        },
      });

      const contactIds: string[] = Array.isArray(req.body.contactIds) ? req.body.contactIds : [];
      if (contactIds.length > 0) {
        const validContacts = await tx.contact.findMany({
          where: { id: { in: contactIds }, organizationId: orgId, deletedAt: null },
          select: { id: true },
        });
        for (let i = 0; i < validContacts.length; i++) {
          await tx.opportunityContact.create({
            data: {
              organizationId: orgId,
              opportunityId: created.id,
              contactId: validContacts[i]!.id,
              isPrimary: i === 0,
            },
          });
        }
      }

      const companyIds: string[] = Array.isArray(req.body.companyIds) ? req.body.companyIds : [];
      if (companyIds.length > 0) {
        const validCompanies = await tx.company.findMany({
          where: { id: { in: companyIds }, organizationId: orgId, deletedAt: null },
          select: { id: true },
        });
        for (let i = 0; i < validCompanies.length; i++) {
          await tx.opportunityCompany.create({
            data: {
              organizationId: orgId,
              opportunityId: created.id,
              companyId: validCompanies[i]!.id,
              isPrimary: i === 0,
            },
          });
        }
      }

      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'OPPORTUNITY_CREATED',
          resourceType: 'OPPORTUNITY',
          resourceId: created.id,
          requestId: req.requestId,
        },
        tx
      );
      return created;
    });

    void dispatchAutomationEvent({
      organizationId: orgId,
      eventType: 'OPPORTUNITY_CREATED',
      entityType: 'OPPORTUNITY',
      entityId: opportunity.id,
      actorId: req.auth!.userId,
      data: opportunity as unknown as Record<string, unknown>,
    });

    sendSuccess(res, 'Opportunity created successfully', opportunity, 201);
  }
);

opportunitiesRouter.get(
  '/:id',
  requirePermission('opportunities', 'read'),
  async (req: Request, res: Response) => {
    await assertOpportunityAccess(req.auth!, String(req.params.id), 'READ');
    const opp = await prisma.opportunity.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
      include: {
        owner: { select: { id: true, firstName: true, lastName: true, email: true } },
        pipeline: { include: { stages: { orderBy: { position: 'asc' } } } },
        stage: true,
        contacts: { include: { contact: true } },
        companies: { include: { company: true } },
        teamMembers: {
          include: { user: { select: { id: true, firstName: true, lastName: true, email: true, jobTitle: true } } },
        },
        activityAssociations: {
          include: { activity: { include: { actor: { select: { id: true, firstName: true, lastName: true } } } } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!opp) throw new NotFoundError('Opportunity');
    sendSuccess(
      res,
      'Opportunity retrieved',
      applyOpportunityFieldRestrictions(req.auth!, opp as unknown as Record<string, unknown>)
    );
  }
);

opportunitiesRouter.patch(
  '/:id',
  requirePermission('opportunities', 'update'),
  validate({ body: updateOpportunitySchema }),
  async (req: Request, res: Response) => {
    const existing = await assertOpportunityAccess(req.auth!, String(req.params.id), 'WRITE');
    const orgId = req.auth!.organizationId;
    const expectedVersion = req.body.version ?? existing.version;

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.opportunity.updateMany({
        where: { id: existing.id, organizationId: orgId, version: expectedVersion, deletedAt: null },
        data: {
          ...(req.body.name !== undefined ? { name: req.body.name } : {}),
          ...(req.body.description !== undefined ? { description: req.body.description } : {}),
          ...(req.body.amount !== undefined ? { amount: req.body.amount } : {}),
          ...(req.body.probability !== undefined ? { probability: req.body.probability } : {}),
          ...(req.body.expectedCloseDate !== undefined
            ? { expectedCloseDate: req.body.expectedCloseDate ? new Date(req.body.expectedCloseDate) : null }
            : {}),
          ...(req.body.status !== undefined ? { status: req.body.status } : {}),
          ...(req.body.lossReason !== undefined ? { lossReason: req.body.lossReason } : {}),
          version: { increment: 1 },
        },
      });
      if (result.count === 0) throw new ConflictError('Opportunity was modified concurrently');
      const fresh = await tx.opportunity.findUniqueOrThrow({ where: { id: existing.id } });
      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'OPPORTUNITY_UPDATED',
          resourceType: 'OPPORTUNITY',
          resourceId: existing.id,
          requestId: req.requestId,
        },
        tx
      );
      return fresh;
    });

    sendSuccess(res, 'Opportunity updated', updated);
  }
);

opportunitiesRouter.delete(
  '/:id',
  requirePermission('opportunities', 'delete'),
  async (req: Request, res: Response) => {
    const existing = await assertOpportunityAccess(req.auth!, String(req.params.id), 'WRITE');
    await prisma.opportunity.update({
      where: { id: existing.id },
      data: { deletedAt: new Date(), version: { increment: 1 } },
    });
    await recordAudit({
      organizationId: req.auth!.organizationId,
      actorId: req.auth!.userId,
      action: 'OPPORTUNITY_DELETED',
      resourceType: 'OPPORTUNITY',
      resourceId: existing.id,
      requestId: req.requestId,
    });
    sendSuccess(res, 'Opportunity deleted', null);
  }
);

opportunitiesRouter.post(
  '/:id/stage',
  requirePermission('opportunities', 'update'),
  validate({ body: moveOpportunityStageSchema }),
  async (req: Request, res: Response) => {
    const existing = await assertOpportunityAccess(req.auth!, String(req.params.id), 'WRITE');
    const orgId = req.auth!.organizationId;
    const expectedVersion = req.body.version ?? existing.version;

    const targetStage = await prisma.pipelineStage.findFirst({
      where: {
        id: req.body.stageId,
        pipelineId: existing.pipelineId,
        organizationId: orgId,
      },
    });
    if (!targetStage) {
      throw new ValidationError('Target stage does not belong to this opportunity pipeline');
    }
    if (targetStage.isLost && !req.body.lossReason && !existing.lossReason) {
      // Optional soft check: keep valid even if brief reason supplied or default
    }

    const nextStatus = targetStage.isWon
      ? OpportunityStatus.WON
      : targetStage.isLost
        ? OpportunityStatus.LOST
        : OpportunityStatus.OPEN;

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.opportunity.updateMany({
        where: { id: existing.id, organizationId: orgId, version: expectedVersion, deletedAt: null },
        data: {
          stageId: targetStage.id,
          probability: targetStage.probability,
          status: nextStatus,
          closedAt: nextStatus === OpportunityStatus.OPEN ? null : new Date(),
          ...(req.body.lossReason ? { lossReason: req.body.lossReason } : {}),
          version: { increment: 1 },
        },
      });
      if (result.count === 0) throw new ConflictError('Opportunity was modified concurrently');

      const fresh = await tx.opportunity.findUniqueOrThrow({
        where: { id: existing.id },
        include: { stage: true },
      });

      const act = await tx.activity.create({
        data: {
          organizationId: orgId,
          actorId: req.auth!.userId,
          type: ActivityType.SYSTEM,
          subject: `Stage moved from ${existing.stage.name} to ${targetStage.name}`,
          completedAt: new Date(),
        },
      });
      await tx.activityAssociation.create({
        data: { organizationId: orgId, activityId: act.id, opportunityId: existing.id },
      });

      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'OPPORTUNITY_STAGE_CHANGED',
          resourceType: 'OPPORTUNITY',
          resourceId: existing.id,
          requestId: req.requestId,
          changes: { fromStage: existing.stage.name, toStage: targetStage.name, status: nextStatus },
        },
        tx
      );
      return fresh;
    });

    void dispatchAutomationEvent({
      organizationId: orgId,
      eventType: 'OPPORTUNITY_STAGE_CHANGED',
      entityType: 'OPPORTUNITY',
      entityId: updated.id,
      actorId: req.auth!.userId,
      data: {
        ...updated,
        stageName: targetStage.name,
      } as unknown as Record<string, unknown>,
    });

    sendSuccess(res, 'Opportunity stage updated', updated);
  }
);

// Many-to-Many Collaboration Team Capstone
opportunitiesRouter.post(
  '/:id/team',
  requirePermission('opportunities', 'manage_team'),
  validate({ body: opportunityTeamMemberSchema }),
  async (req: Request, res: Response) => {
    const opp = await assertOpportunityAccess(req.auth!, String(req.params.id), 'WRITE');
    const orgId = req.auth!.organizationId;

    const collaborator = await prisma.user.findFirst({
      where: { id: req.body.userId, organizationId: orgId, status: 'ACTIVE' },
    });
    if (!collaborator) throw new NotFoundError('User in organization');

    const member = await prisma.$transaction(async (tx) => {
      const upserted = await tx.opportunityTeamMember.upsert({
        where: { opportunityId_userId: { opportunityId: opp.id, userId: collaborator.id } },
        update: {
          teamRole: req.body.teamRole,
          accessLevel: req.body.accessLevel,
        },
        create: {
          organizationId: orgId,
          opportunityId: opp.id,
          userId: collaborator.id,
          teamRole: req.body.teamRole,
          accessLevel: req.body.accessLevel,
        },
        include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } },
      });
      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'OPPORTUNITY_TEAM_UPDATED',
          resourceType: 'OPPORTUNITY',
          resourceId: opp.id,
          requestId: req.requestId,
          changes: { collaboratorId: collaborator.id, teamRole: req.body.teamRole, accessLevel: req.body.accessLevel },
        },
        tx
      );
      return upserted;
    });

    sendSuccess(res, 'Opportunity collaboration team updated', member, 201);
  }
);

opportunitiesRouter.delete(
  '/:id/team/:userId',
  requirePermission('opportunities', 'manage_team'),
  async (req: Request, res: Response) => {
    const opp = await assertOpportunityAccess(req.auth!, String(req.params.id), 'WRITE');
    const orgId = req.auth!.organizationId;
    if (String(req.params.userId) === opp.ownerId) {
      throw new ValidationError('Cannot remove the primary opportunity owner from collaboration team');
    }

    const existing = await prisma.opportunityTeamMember.findUnique({
      where: { opportunityId_userId: { opportunityId: opp.id, userId: String(req.params.userId) } },
    });
    if (!existing) throw new NotFoundError('Team collaborator');

    await prisma.opportunityTeamMember.delete({ where: { id: existing.id } });
    await recordAudit({
      organizationId: orgId,
      actorId: req.auth!.userId,
      action: 'OPPORTUNITY_TEAM_MEMBER_REMOVED',
      resourceType: 'OPPORTUNITY',
      resourceId: opp.id,
      requestId: req.requestId,
      changes: { removedUserId: String(req.params.userId) },
    });

    sendSuccess(res, 'Team collaborator removed', null);
  }
);

opportunitiesRouter.post(
  '/:id/contacts',
  requirePermission('opportunities', 'update'),
  validate({
    body: z.object({
      contactId: z.string().min(1),
      role: z.string().max(80).optional(),
      isPrimary: z.boolean().default(false),
    }),
  }),
  async (req: Request, res: Response) => {
    const opp = await assertOpportunityAccess(req.auth!, String(req.params.id), 'WRITE');
    const orgId = req.auth!.organizationId;
    const contact = await prisma.contact.findFirst({
      where: { id: req.body.contactId, organizationId: orgId, deletedAt: null },
    });
    if (!contact) throw new NotFoundError('Contact');

    const link = await prisma.opportunityContact.upsert({
      where: { opportunityId_contactId: { opportunityId: opp.id, contactId: contact.id } },
      update: { role: req.body.role || null, isPrimary: req.body.isPrimary },
      create: {
        organizationId: orgId,
        opportunityId: opp.id,
        contactId: contact.id,
        role: req.body.role || null,
        isPrimary: req.body.isPrimary,
      },
      include: { contact: true },
    });
    sendSuccess(res, 'Contact linked to opportunity', link, 201);
  }
);

opportunitiesRouter.post(
  '/:id/companies',
  requirePermission('opportunities', 'update'),
  validate({
    body: z.object({
      companyId: z.string().min(1),
      role: z.string().max(80).optional(),
      isPrimary: z.boolean().default(false),
    }),
  }),
  async (req: Request, res: Response) => {
    const opp = await assertOpportunityAccess(req.auth!, String(req.params.id), 'WRITE');
    const orgId = req.auth!.organizationId;
    const company = await prisma.company.findFirst({
      where: { id: req.body.companyId, organizationId: orgId, deletedAt: null },
    });
    if (!company) throw new NotFoundError('Company');

    const link = await prisma.opportunityCompany.upsert({
      where: { opportunityId_companyId: { opportunityId: opp.id, companyId: company.id } },
      update: { role: req.body.role || null, isPrimary: req.body.isPrimary },
      create: {
        organizationId: orgId,
        opportunityId: opp.id,
        companyId: company.id,
        role: req.body.role || null,
        isPrimary: req.body.isPrimary,
      },
      include: { company: true },
    });
    sendSuccess(res, 'Company linked to opportunity', link, 201);
  }
);
