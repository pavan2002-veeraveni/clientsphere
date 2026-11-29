import { Router, type Request, type Response } from 'express';
import {
  DuplicateEntityType,
  ImportJobStatus,
  ImportRecordStatus,
  LeadStatus,
  Prisma,
} from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../database/prisma.js';
import { safeEnqueue } from '../../jobs/queues.js';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { intelligenceClient } from '../../utils/intelligence-client.js';
import { NotFoundError, ValidationError } from '../../utils/errors.js';
import { buildPaginationMeta, sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../audit/service.js';
import { dispatchAutomationEvent } from '../automation/routes.js';

interface FastApiValidateResponse {
  total_rows: number;
  valid_count: number;
  duplicate_count: number;
  error_count: number;
  rows: Array<{
    row_number: number;
    status: 'VALID' | 'DUPLICATE_CANDIDATE' | 'INVALID';
    normalized_data: {
      first_name: string;
      last_name: string;
      email: string | null;
      normalized_email: string | null;
      phone: string | null;
      normalized_phone: string | null;
      company_name: string | null;
      job_title: string | null;
      industry: string | null;
      company_size: string | null;
      source: string;
    };
    duplicate_matches: Array<{
      target_id: string;
      confidence_score: number;
      reasons: unknown[];
    }>;
  }>;
  errors: Array<{
    row_number: number;
    field?: string | null;
    error_code: string;
    message: string;
    raw_row: Record<string, unknown>;
  }>;
}

export async function processImportJob(importJobId: string, organizationId: string, actorId: string) {
  const job = await prisma.importJob.findFirst({
    where: { id: importJobId, organizationId },
  });
  if (!job || !job.rawContent) {
    throw new NotFoundError('Import job');
  }

  await prisma.importJob.update({
    where: { id: job.id },
    data: { status: ImportJobStatus.PROCESSING, startedAt: new Date() },
  });

  try {
    const existingLeads = await prisma.lead.findMany({
      where: { organizationId, deletedAt: null },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        companyName: true,
      },
      take: 2000,
    });

    const validationResult = await intelligenceClient.post<unknown, FastApiValidateResponse>(
      '/api/v1/processing/csv/validate',
      {
        csv_content: job.rawContent,
        column_mapping: job.columnMapping,
        existing_records: existingLeads.map((l) => ({
          id: l.id,
          first_name: l.firstName,
          last_name: l.lastName,
          email: l.email,
          phone: l.phone,
          company_name: l.companyName,
        })),
      }
    );

    await prisma.$transaction(async (tx) => {
      for (const err of validationResult.errors) {
        await tx.importError.create({
          data: {
            organizationId,
            importJobId: job.id,
            rowNumber: err.row_number,
            fieldName: err.field || null,
            errorCode: err.error_code,
            message: err.message,
            rawRow: err.raw_row as Prisma.InputJsonValue,
          },
        });
      }

      for (const row of validationResult.rows) {
        let createdLeadId: string | null = null;
        let recordStatus: ImportRecordStatus = ImportRecordStatus.PENDING;

        if (row.status === 'VALID') {
          const d = row.normalized_data;
          const lead = await tx.lead.create({
            data: {
              organizationId,
              ownerId: actorId,
              firstName: d.first_name,
              lastName: d.last_name,
              email: d.email,
              normalizedEmail: d.normalized_email,
              phone: d.phone,
              normalizedPhone: d.normalized_phone,
              companyName: d.company_name,
              jobTitle: d.job_title,
              industry: d.industry,
              companySize: d.company_size,
              source: d.source || 'CSV_IMPORT',
              status: LeadStatus.NEW,
            },
          });
          createdLeadId = lead.id;
          recordStatus = ImportRecordStatus.IMPORTED;
        } else if (row.status === 'DUPLICATE_CANDIDATE') {
          recordStatus = ImportRecordStatus.DUPLICATE_FLAGGED;
          const d = row.normalized_data;
          const stagedLead = await tx.lead.create({
            data: {
              organizationId,
              ownerId: actorId,
              firstName: d.first_name,
              lastName: d.last_name,
              email: d.email,
              normalizedEmail: d.normalized_email,
              phone: d.phone,
              normalizedPhone: d.normalized_phone,
              companyName: d.company_name,
              jobTitle: d.job_title,
              source: d.source || 'CSV_IMPORT',
              status: LeadStatus.NEW,
              notes: 'Flagged as potential duplicate during CSV import',
            },
          });
          createdLeadId = stagedLead.id;

          for (const m of row.duplicate_matches.slice(0, 2)) {
            if (!m.target_id.startsWith('csv-row-')) {
              await tx.duplicateCandidate.upsert({
                where: {
                  organizationId_entityType_sourceRecordId_targetRecordId: {
                    organizationId,
                    entityType: DuplicateEntityType.LEAD,
                    sourceRecordId: stagedLead.id,
                    targetRecordId: m.target_id,
                  },
                },
                update: { confidenceScore: m.confidence_score },
                create: {
                  organizationId,
                  entityType: DuplicateEntityType.LEAD,
                  sourceRecordId: stagedLead.id,
                  targetRecordId: m.target_id,
                  confidenceScore: m.confidence_score,
                  matchReasons: m.reasons as Prisma.InputJsonValue,
                },
              });
            }
          }
        } else {
          recordStatus = ImportRecordStatus.ERROR;
        }

        await tx.importRecord.create({
          data: {
            organizationId,
            importJobId: job.id,
            rowNumber: row.row_number,
            rawPayload: row.normalized_data as Prisma.InputJsonValue,
            normalizedPayload: row.normalized_data as Prisma.InputJsonValue,
            status: recordStatus,
            createdLeadId,
          },
        });
      }

      const finalStatus =
        validationResult.error_count > 0
          ? ImportJobStatus.COMPLETED_WITH_ERRORS
          : ImportJobStatus.COMPLETED;

      await tx.importJob.update({
        where: { id: job.id },
        data: {
          status: finalStatus,
          totalRows: validationResult.total_rows,
          processedRows: validationResult.total_rows,
          successCount: validationResult.valid_count,
          duplicateCount: validationResult.duplicate_count,
          errorCount: validationResult.error_count,
          completedAt: new Date(),
        },
      });
    });

    await dispatchAutomationEvent({
      organizationId,
      eventType: 'IMPORT_COMPLETED',
      entityType: 'IMPORT_JOB',
      entityId: job.id,
      actorId,
      data: {
        totalRows: validationResult.total_rows,
        successCount: validationResult.valid_count,
        duplicateCount: validationResult.duplicate_count,
        errorCount: validationResult.error_count,
      },
    });
  } catch (err) {
    await prisma.importJob.update({
      where: { id: job.id },
      data: { status: ImportJobStatus.FAILED, completedAt: new Date() },
    });
    throw err;
  }
}

export const importsRouter = Router();
importsRouter.use(authenticate, resolveTenant);

importsRouter.post(
  '/preview',
  requirePermission('imports', 'create'),
  validate({ body: z.object({ csvContent: z.string().min(1), sampleSize: z.number().int().min(1).max(50).default(10) }) }),
  async (req: Request, res: Response) => {
    const preview = await intelligenceClient.post('/api/v1/processing/csv/preview', {
      csv_content: req.body.csvContent,
      sample_size: req.body.sampleSize,
    });
    sendSuccess(res, 'CSV preview generated', preview);
  }
);

importsRouter.get('/', requirePermission('imports', 'read'), async (req: Request, res: Response) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
  const where = { organizationId: req.auth!.organizationId };
  const [items, total] = await Promise.all([
    prisma.importJob.findMany({
      where,
      select: {
        id: true,
        fileName: true,
        status: true,
        totalRows: true,
        processedRows: true,
        successCount: true,
        duplicateCount: true,
        errorCount: true,
        startedAt: true,
        completedAt: true,
        createdAt: true,
        createdBy: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.importJob.count({ where }),
  ]);
  sendSuccess(res, 'Import jobs retrieved', items, 200, buildPaginationMeta(page, limit, total));
});

importsRouter.post(
  '/',
  requirePermission('imports', 'create'),
  validate({
    body: z.object({
      fileName: z.string().min(1).max(200),
      csvContent: z.string().min(1),
      columnMapping: z.record(z.string()).default({}),
    }),
  }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    if (req.body.csvContent.length > 5_000_000) {
      throw new ValidationError('CSV payload exceeds 5MB limit');
    }

    const job = await prisma.importJob.create({
      data: {
        organizationId: orgId,
        createdById: req.auth!.userId,
        fileName: req.body.fileName,
        rawContent: req.body.csvContent,
        columnMapping: req.body.columnMapping,
        status: ImportJobStatus.PENDING,
      },
    });

    await recordAudit({
      organizationId: orgId,
      actorId: req.auth!.userId,
      action: 'IMPORT_JOB_CREATED',
      resourceType: 'IMPORT_JOB',
      resourceId: job.id,
      requestId: req.requestId,
    });

    const queued = await safeEnqueue('IMPORTS', 'process-csv-import', {
      importJobId: job.id,
      organizationId: orgId,
      actorId: req.auth!.userId,
    });

    if (!queued.queued) {
      await processImportJob(job.id, orgId, req.auth!.userId);
    }

    const fresh = await prisma.importJob.findUniqueOrThrow({
      where: { id: job.id },
      select: {
        id: true,
        fileName: true,
        status: true,
        totalRows: true,
        processedRows: true,
        successCount: true,
        duplicateCount: true,
        errorCount: true,
        createdAt: true,
        completedAt: true,
      },
    });

    sendSuccess(res, 'Import job initiated', fresh, 201);
  }
);

importsRouter.get('/:id', requirePermission('imports', 'read'), async (req: Request, res: Response) => {
  const job = await prisma.importJob.findFirst({
    where: { id: String(req.params.id), organizationId: req.auth!.organizationId },
    include: {
      records: { orderBy: { rowNumber: 'asc' }, take: 200 },
      errors: { orderBy: { rowNumber: 'asc' }, take: 200 },
    },
  });
  if (!job) throw new NotFoundError('Import job');
  sendSuccess(res, 'Import job details retrieved', job);
});
