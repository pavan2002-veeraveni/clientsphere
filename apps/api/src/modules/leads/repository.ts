import { LeadStatus, Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma.js';

export class LeadsRepository {
  async list(params: {
    where: Prisma.LeadWhereInput;
    orderBy: Prisma.LeadOrderByWithRelationInput;
    skip: number;
    take: number;
  }) {
    const [items, total] = await Promise.all([
      prisma.lead.findMany({
        where: params.where,
        include: { owner: { select: { id: true, firstName: true, lastName: true, email: true } } },
        orderBy: params.orderBy,
        skip: params.skip,
        take: params.take,
      }),
      prisma.lead.count({ where: params.where }),
    ]);
    return { items, total };
  }

  async findByNormalizedEmail(organizationId: string, normalizedEmail: string) {
    return prisma.lead.findFirst({
      where: { organizationId, normalizedEmail, deletedAt: null },
    });
  }

  async findDetail(id: string, organizationId: string) {
    return prisma.lead.findFirst({
      where: { id, organizationId, deletedAt: null },
      include: {
        owner: { select: { id: true, firstName: true, lastName: true, email: true } },
        leadScores: { orderBy: { computedAt: 'desc' }, take: 5 },
        leadContacts: { include: { contact: true } },
        leadCompanies: { include: { company: true } },
        activityAssociations: {
          include: {
            activity: { include: { actor: { select: { id: true, firstName: true, lastName: true } } } },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
  }

  async listActivities(id: string, organizationId: string) {
    return prisma.activityAssociation.findMany({
      where: { organizationId, leadId: id },
      include: {
        activity: { include: { actor: { select: { id: true, firstName: true, lastName: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async softDelete(id: string, organizationId: string, tx: Prisma.TransactionClient) {
    return tx.lead.updateMany({
      where: { id, organizationId, deletedAt: null },
      data: { deletedAt: new Date(), version: { increment: 1 } },
    });
  }

  async findActiveUserInOrg(userId: string, organizationId: string) {
    return prisma.user.findFirst({
      where: { id: userId, organizationId, status: 'ACTIVE' },
    });
  }

  buildVisibilityFilter(userId: string, canViewOrg: boolean): Prisma.LeadWhereInput {
    return canViewOrg
      ? {}
      : {
          OR: [
            { ownerId: userId },
            {
              // Also allow leads explicitly shared via record_shares
              organization: {
                recordShares: {
                  some: { entityType: 'LEAD', sharedWithId: userId },
                },
              },
            },
          ],
        };
  }

  static readonly LeadStatus = LeadStatus;
}

export const leadsRepository = new LeadsRepository();
