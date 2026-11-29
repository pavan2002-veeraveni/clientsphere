import { Router, type Request, type Response } from 'express';
import { Prisma } from '@prisma/client';
import {
  createCompanySchema,
  normalizeCompanyName,
  normalizeDomain,
  paginationQuerySchema,
  updateCompanySchema,
} from '@clientsphere/validation';
import { ERROR_CODES } from '@clientsphere/api-contracts';
import { prisma } from '../../database/prisma.js';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';
import { buildPaginationMeta, sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../audit/service.js';

export const companiesRouter = Router();
companiesRouter.use(authenticate, resolveTenant);

companiesRouter.get(
  '/',
  requirePermission('companies', 'read'),
  validate({ query: paginationQuerySchema }),
  async (req: Request, res: Response) => {
    const { page, limit, search, sortOrder } = req.query as unknown as {
      page: number;
      limit: number;
      search?: string;
      sortOrder: 'asc' | 'desc';
    };
    const orgId = req.auth!.organizationId;
    const where: Prisma.CompanyWhereInput = {
      organizationId: orgId,
      deletedAt: null,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { domain: { contains: search, mode: 'insensitive' } },
              { industry: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.company.findMany({
        where,
        include: {
          owner: { select: { id: true, firstName: true, lastName: true } },
          _count: { select: { contacts: true, opportunities: true } },
        },
        orderBy: { createdAt: sortOrder },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.company.count({ where }),
    ]);

    sendSuccess(res, 'Companies retrieved', items, 200, buildPaginationMeta(page, limit, total));
  }
);

companiesRouter.post(
  '/',
  requirePermission('companies', 'create'),
  validate({ body: createCompanySchema }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const normName = normalizeCompanyName(req.body.name);
    const normDomain = normalizeDomain(req.body.domain);

    if (normDomain) {
      const dup = await prisma.company.findFirst({
        where: { organizationId: orgId, normalizedDomain: normDomain, deletedAt: null },
      });
      if (dup) {
        throw new ConflictError(`Company with domain ${normDomain} already exists`, ERROR_CODES.DUPLICATE_RECORD);
      }
    }

    const company = await prisma.$transaction(async (tx) => {
      const created = await tx.company.create({
        data: {
          organizationId: orgId,
          ownerId: req.auth!.userId,
          name: req.body.name,
          normalizedName: normName || req.body.name.toLowerCase(),
          domain: normDomain,
          normalizedDomain: normDomain,
          industry: req.body.industry || null,
          employeeCount: req.body.employeeCount ?? null,
          annualRevenue: req.body.annualRevenue ?? null,
          phone: req.body.phone || null,
          city: req.body.city || null,
          country: req.body.country || null,
          website: req.body.website || null,
        },
      });
      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'COMPANY_CREATED',
          resourceType: 'COMPANY',
          resourceId: created.id,
          requestId: req.requestId,
        },
        tx
      );
      return created;
    });

    sendSuccess(res, 'Company created successfully', company, 201);
  }
);

companiesRouter.get('/:id', requirePermission('companies', 'read'), async (req: Request, res: Response) => {
  const company = await prisma.company.findFirst({
    where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
    include: {
      owner: { select: { id: true, firstName: true, lastName: true } },
      contacts: { include: { contact: true } },
      opportunities: { include: { opportunity: { include: { stage: true, owner: { select: { id: true, firstName: true, lastName: true } } } } } },
      activityAssociations: {
        include: { activity: { include: { actor: { select: { id: true, firstName: true, lastName: true } } } } },
        orderBy: { createdAt: 'desc' },
      },
    },
  });
  if (!company) throw new NotFoundError('Company');
  sendSuccess(res, 'Company retrieved', company);
});

companiesRouter.patch(
  '/:id',
  requirePermission('companies', 'update'),
  validate({ body: updateCompanySchema }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const existing = await prisma.company.findFirst({
      where: { id: String(req.params.id), organizationId: orgId, deletedAt: null },
    });
    if (!existing) throw new NotFoundError('Company');
    const expectedVersion = req.body.version ?? existing.version;

    const updated = await prisma.$transaction(async (tx) => {
      const normName = req.body.name ? normalizeCompanyName(req.body.name) : existing.normalizedName;
      const normDomain = req.body.domain !== undefined ? normalizeDomain(req.body.domain) : existing.normalizedDomain;

      const result = await tx.company.updateMany({
        where: { id: existing.id, organizationId: orgId, version: expectedVersion, deletedAt: null },
        data: {
          ...(req.body.name !== undefined ? { name: req.body.name, normalizedName: normName } : {}),
          ...(req.body.domain !== undefined ? { domain: normDomain, normalizedDomain: normDomain } : {}),
          ...(req.body.industry !== undefined ? { industry: req.body.industry || null } : {}),
          ...(req.body.employeeCount !== undefined ? { employeeCount: req.body.employeeCount } : {}),
          ...(req.body.annualRevenue !== undefined ? { annualRevenue: req.body.annualRevenue } : {}),
          ...(req.body.phone !== undefined ? { phone: req.body.phone || null } : {}),
          ...(req.body.city !== undefined ? { city: req.body.city || null } : {}),
          ...(req.body.country !== undefined ? { country: req.body.country || null } : {}),
          ...(req.body.website !== undefined ? { website: req.body.website || null } : {}),
          version: { increment: 1 },
        },
      });
      if (result.count === 0) throw new ConflictError('Company was modified concurrently');
      const fresh = await tx.company.findUniqueOrThrow({ where: { id: existing.id } });
      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'COMPANY_UPDATED',
          resourceType: 'COMPANY',
          resourceId: existing.id,
          requestId: req.requestId,
        },
        tx
      );
      return fresh;
    });

    sendSuccess(res, 'Company updated', updated);
  }
);

companiesRouter.delete('/:id', requirePermission('companies', 'delete'), async (req: Request, res: Response) => {
  const existing = await prisma.company.findFirst({
    where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
  });
  if (!existing) throw new NotFoundError('Company');
  await prisma.company.update({
    where: { id: existing.id },
    data: { deletedAt: new Date(), version: { increment: 1 } },
  });
  await recordAudit({
    organizationId: req.auth!.organizationId,
    actorId: req.auth!.userId,
    action: 'COMPANY_DELETED',
    resourceType: 'COMPANY',
    resourceId: existing.id,
    requestId: req.requestId,
  });
  sendSuccess(res, 'Company deleted', null);
});
