import { Router, type Request, type Response } from 'express';
import { DuplicateEntityType, DuplicateStatus, Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../database/prisma.js';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { NotFoundError, ValidationError } from '../../utils/errors.js';
import { intelligenceClient } from '../../utils/intelligence-client.js';
import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../audit/service.js';

export const deduplicationRouter = Router();
deduplicationRouter.use(authenticate, resolveTenant);

deduplicationRouter.get('/candidates', requirePermission('deduplication', 'read'), async (req: Request, res: Response) => {
  const status = (req.query.status as DuplicateStatus) || DuplicateStatus.PENDING;
  const candidates = await prisma.duplicateCandidate.findMany({
    where: { organizationId: req.auth!.organizationId, status },
    orderBy: [{ confidenceScore: 'desc' }, { createdAt: 'desc' }],
    take: 100,
  });
  sendSuccess(res, 'Duplicate candidates retrieved', candidates);
});

deduplicationRouter.post(
  '/scan',
  requirePermission('deduplication', 'read'),
  validate({ body: z.object({ entityType: z.enum(['LEAD', 'CONTACT', 'COMPANY']).default('LEAD'), minConfidence: z.number().min(0.3).max(1).default(0.6) }) }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const entityType = req.body.entityType as DuplicateEntityType;

    let records: Array<Record<string, unknown>> = [];
    if (entityType === 'LEAD') {
      const leads = await prisma.lead.findMany({
        where: { organizationId: orgId, deletedAt: null },
        take: 500,
      });
      records = leads.map((l) => ({
        id: l.id,
        first_name: l.firstName,
        last_name: l.lastName,
        email: l.email,
        phone: l.phone,
        company_name: l.companyName,
      }));
    } else if (entityType === 'CONTACT') {
      const contacts = await prisma.contact.findMany({
        where: { organizationId: orgId, deletedAt: null },
        take: 500,
      });
      records = contacts.map((c) => ({
        id: c.id,
        first_name: c.firstName,
        last_name: c.lastName,
        email: c.email,
        phone: c.phone,
      }));
    } else {
      const companies = await prisma.company.findMany({
        where: { organizationId: orgId, deletedAt: null },
        take: 500,
      });
      records = companies.map((co) => ({
        id: co.id,
        name: co.name,
        company_name: co.name,
        domain: co.domain,
        phone: co.phone,
      }));
    }

    const result = await intelligenceClient.post<
      unknown,
      {
        candidates_found: number;
        matches: Array<{
          source_id: string;
          target_id: string;
          confidence_score: number;
          match_reasons: unknown[];
        }>;
      }
    >('/api/v1/processing/duplicates', {
      entity_type: entityType,
      candidates: records,
      existing: [],
      min_confidence: req.body.minConfidence,
    });

    for (const match of result.matches) {
      await prisma.duplicateCandidate.upsert({
        where: {
          organizationId_entityType_sourceRecordId_targetRecordId: {
            organizationId: orgId,
            entityType,
            sourceRecordId: match.source_id,
            targetRecordId: match.target_id,
          },
        },
        update: {
          confidenceScore: match.confidence_score,
          matchReasons: match.match_reasons as Prisma.InputJsonValue,
        },
        create: {
          organizationId: orgId,
          entityType,
          sourceRecordId: match.source_id,
          targetRecordId: match.target_id,
          confidenceScore: match.confidence_score,
          matchReasons: match.match_reasons as Prisma.InputJsonValue,
        },
      });
    }

    sendSuccess(res, 'Duplicate scan completed', result);
  }
);

deduplicationRouter.post(
  '/candidates/:id/merge',
  requirePermission('deduplication', 'resolve'),
  validate({ body: z.object({ keepRecordId: z.string().optional() }) }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const candidate = await prisma.duplicateCandidate.findFirst({
      where: { id: String(req.params.id), organizationId: orgId },
    });
    if (!candidate) throw new NotFoundError('Duplicate candidate');

    const keepId = req.body.keepRecordId || candidate.targetRecordId;
    const discardId = keepId === candidate.targetRecordId ? candidate.sourceRecordId : candidate.targetRecordId;
    if (keepId !== candidate.sourceRecordId && keepId !== candidate.targetRecordId) {
      throw new ValidationError('keepRecordId must be one of the candidate pair');
    }

    await prisma.$transaction(async (tx) => {
      if (candidate.entityType === 'LEAD') {
        await tx.lead.updateMany({
          where: { id: discardId, organizationId: orgId },
          data: { deletedAt: new Date(), notes: `Merged into lead ${keepId}` },
        });
      } else if (candidate.entityType === 'CONTACT') {
        await tx.contactCompany.updateMany({
          where: { contactId: discardId, organizationId: orgId },
          data: { contactId: keepId },
        }).catch(() => {});
        await tx.contact.updateMany({
          where: { id: discardId, organizationId: orgId },
          data: { deletedAt: new Date() },
        });
      } else if (candidate.entityType === 'COMPANY') {
        await tx.company.updateMany({
          where: { id: discardId, organizationId: orgId },
          data: { deletedAt: new Date() },
        });
      }

      await tx.duplicateCandidate.update({
        where: { id: candidate.id },
        data: {
          status: DuplicateStatus.MERGED,
          reviewedById: req.auth!.userId,
          reviewedAt: new Date(),
        },
      });

      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'DUPLICATE_MERGED',
          resourceType: candidate.entityType,
          resourceId: keepId,
          requestId: req.requestId,
          changes: { mergedAwayId: discardId, candidateId: candidate.id },
        },
        tx
      );
    });

    sendSuccess(res, 'Records merged successfully', { keptRecordId: keepId, archivedRecordId: discardId });
  }
);

deduplicationRouter.post(
  '/candidates/:id/dismiss',
  requirePermission('deduplication', 'resolve'),
  async (req: Request, res: Response) => {
    const candidate = await prisma.duplicateCandidate.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId },
    });
    if (!candidate) throw new NotFoundError('Duplicate candidate');

    const updated = await prisma.duplicateCandidate.update({
      where: { id: candidate.id },
      data: {
        status: DuplicateStatus.DISMISSED,
        reviewedById: req.auth!.userId,
        reviewedAt: new Date(),
      },
    });
    sendSuccess(res, 'Duplicate candidate dismissed', updated);
  }
);
