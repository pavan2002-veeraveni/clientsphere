import { Router, type Request, type Response } from 'express';
import { Prisma } from '@prisma/client';
import {
  associateContactCompanySchema,
  createContactSchema,
  normalizeEmail,
  normalizePhone,
  paginationQuerySchema,
  updateContactSchema,
} from '@clientsphere/validation';
import { ERROR_CODES } from '@clientsphere/api-contracts';
import { prisma } from '../../database/prisma.js';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';
import { buildPaginationMeta, sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../audit/service.js';

export const contactsRouter = Router();
contactsRouter.use(authenticate, resolveTenant);

contactsRouter.get(
  '/',
  requirePermission('contacts', 'read'),
  validate({ query: paginationQuerySchema }),
  async (req: Request, res: Response) => {
    const { page, limit, search, sortOrder } = req.query as unknown as {
      page: number;
      limit: number;
      search?: string;
      sortOrder: 'asc' | 'desc';
    };
    const orgId = req.auth!.organizationId;
    const where: Prisma.ContactWhereInput = {
      organizationId: orgId,
      deletedAt: null,
      ...(search
        ? {
            OR: [
              { firstName: { contains: search, mode: 'insensitive' } },
              { lastName: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
              { jobTitle: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.contact.findMany({
        where,
        include: {
          owner: { select: { id: true, firstName: true, lastName: true } },
          companies: { include: { company: { select: { id: true, name: true, domain: true } } } },
        },
        orderBy: { createdAt: sortOrder },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.contact.count({ where }),
    ]);

    sendSuccess(res, 'Contacts retrieved', items, 200, buildPaginationMeta(page, limit, total));
  }
);

contactsRouter.post(
  '/',
  requirePermission('contacts', 'create'),
  validate({ body: createContactSchema }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const normEmail = normalizeEmail(req.body.email);
    const normPhone = normalizePhone(req.body.phone);

    if (normEmail) {
      const dup = await prisma.contact.findFirst({
        where: { organizationId: orgId, normalizedEmail: normEmail, deletedAt: null },
      });
      if (dup) {
        throw new ConflictError(`Contact with email ${normEmail} already exists`, ERROR_CODES.DUPLICATE_RECORD);
      }
    }

    const contact = await prisma.$transaction(async (tx) => {
      const created = await tx.contact.create({
        data: {
          organizationId: orgId,
          ownerId: req.auth!.userId,
          firstName: req.body.firstName,
          lastName: req.body.lastName,
          email: normEmail,
          normalizedEmail: normEmail,
          phone: req.body.phone || null,
          normalizedPhone: normPhone,
          jobTitle: req.body.jobTitle || null,
          department: req.body.department || null,
          linkedinUrl: req.body.linkedinUrl || null,
        },
      });

      const companyIds: string[] = Array.isArray(req.body.companyIds) ? req.body.companyIds : [];
      if (companyIds.length > 0) {
        const validCompanies = await tx.company.findMany({
          where: { id: { in: companyIds }, organizationId: orgId, deletedAt: null },
          select: { id: true },
        });
        for (let i = 0; i < validCompanies.length; i++) {
          await tx.contactCompany.create({
            data: {
              organizationId: orgId,
              contactId: created.id,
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
          action: 'CONTACT_CREATED',
          resourceType: 'CONTACT',
          resourceId: created.id,
          requestId: req.requestId,
        },
        tx
      );
      return created;
    });

    sendSuccess(res, 'Contact created successfully', contact, 201);
  }
);

contactsRouter.get('/:id', requirePermission('contacts', 'read'), async (req: Request, res: Response) => {
  const contact = await prisma.contact.findFirst({
    where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
    include: {
      owner: { select: { id: true, firstName: true, lastName: true, email: true } },
      companies: { include: { company: true } },
      opportunities: { include: { opportunity: { include: { stage: true } } } },
      activityAssociations: {
        include: { activity: { include: { actor: { select: { id: true, firstName: true, lastName: true } } } } },
        orderBy: { createdAt: 'desc' },
      },
      consentRecords: true,
    },
  });
  if (!contact) throw new NotFoundError('Contact');
  sendSuccess(res, 'Contact retrieved', contact);
});

contactsRouter.patch(
  '/:id',
  requirePermission('contacts', 'update'),
  validate({ body: updateContactSchema }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const existing = await prisma.contact.findFirst({
      where: { id: String(req.params.id), organizationId: orgId, deletedAt: null },
    });
    if (!existing) throw new NotFoundError('Contact');
    const expectedVersion = req.body.version ?? existing.version;

    const normEmail = req.body.email !== undefined ? normalizeEmail(req.body.email) : existing.normalizedEmail;
    const normPhone = req.body.phone !== undefined ? normalizePhone(req.body.phone) : existing.normalizedPhone;

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.contact.updateMany({
        where: { id: existing.id, organizationId: orgId, version: expectedVersion, deletedAt: null },
        data: {
          ...(req.body.firstName !== undefined ? { firstName: req.body.firstName } : {}),
          ...(req.body.lastName !== undefined ? { lastName: req.body.lastName } : {}),
          ...(req.body.email !== undefined ? { email: normEmail, normalizedEmail: normEmail } : {}),
          ...(req.body.phone !== undefined ? { phone: req.body.phone || null, normalizedPhone: normPhone } : {}),
          ...(req.body.jobTitle !== undefined ? { jobTitle: req.body.jobTitle || null } : {}),
          ...(req.body.department !== undefined ? { department: req.body.department || null } : {}),
          ...(req.body.linkedinUrl !== undefined ? { linkedinUrl: req.body.linkedinUrl || null } : {}),
          version: { increment: 1 },
        },
      });
      if (result.count === 0) throw new ConflictError('Contact was modified concurrently');
      const fresh = await tx.contact.findUniqueOrThrow({ where: { id: existing.id } });
      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'CONTACT_UPDATED',
          resourceType: 'CONTACT',
          resourceId: existing.id,
          requestId: req.requestId,
        },
        tx
      );
      return fresh;
    });

    sendSuccess(res, 'Contact updated', updated);
  }
);

contactsRouter.delete('/:id', requirePermission('contacts', 'delete'), async (req: Request, res: Response) => {
  const existing = await prisma.contact.findFirst({
    where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
  });
  if (!existing) throw new NotFoundError('Contact');
  await prisma.contact.update({
    where: { id: existing.id },
    data: { deletedAt: new Date(), version: { increment: 1 } },
  });
  await recordAudit({
    organizationId: req.auth!.organizationId,
    actorId: req.auth!.userId,
    action: 'CONTACT_DELETED',
    resourceType: 'CONTACT',
    resourceId: existing.id,
    requestId: req.requestId,
  });
  sendSuccess(res, 'Contact deleted', null);
});

// Many-to-many Capstone: Contact <-> Multiple Companies
contactsRouter.post(
  '/:id/companies',
  requirePermission('contacts', 'update'),
  validate({ body: associateContactCompanySchema }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const [contact, company] = await Promise.all([
      prisma.contact.findFirst({ where: { id: String(req.params.id), organizationId: orgId, deletedAt: null } }),
      prisma.company.findFirst({ where: { id: req.body.companyId, organizationId: orgId, deletedAt: null } }),
    ]);
    if (!contact) throw new NotFoundError('Contact');
    if (!company) throw new NotFoundError('Company');

    const link = await prisma.$transaction(async (tx) => {
      if (req.body.isPrimary) {
        await tx.contactCompany.updateMany({
          where: { contactId: contact.id, organizationId: orgId },
          data: { isPrimary: false },
        });
      }
      const created = await tx.contactCompany.create({
        data: {
          organizationId: orgId,
          contactId: contact.id,
          companyId: company.id,
          role: req.body.role || null,
          title: req.body.title || null,
          isPrimary: req.body.isPrimary ?? false,
        },
        include: { company: true },
      });
      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'CONTACT_COMPANY_LINKED',
          resourceType: 'CONTACT',
          resourceId: contact.id,
          requestId: req.requestId,
          changes: { companyId: company.id, role: req.body.role },
        },
        tx
      );
      return created;
    });

    sendSuccess(res, 'Company associated with contact', link, 201);
  }
);

contactsRouter.delete(
  '/:id/companies/:companyId',
  requirePermission('contacts', 'update'),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const existing = await prisma.contactCompany.findFirst({
      where: {
        organizationId: orgId,
        contactId: String(String(req.params.id)),
        companyId: String(req.params.companyId),
      },
    });
    if (!existing) throw new NotFoundError('Contact-company association');
    await prisma.contactCompany.delete({ where: { id: existing.id } });
    await recordAudit({
      organizationId: orgId,
      actorId: req.auth!.userId,
      action: 'CONTACT_COMPANY_UNLINKED',
      resourceType: 'CONTACT',
      resourceId: String(String(req.params.id)),
      requestId: req.requestId,
      changes: { companyId: String(req.params.companyId) },
    });
    sendSuccess(res, 'Company association removed from contact', null);
  }
);
