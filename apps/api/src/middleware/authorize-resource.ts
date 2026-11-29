import type { AuthContext } from './auth.js';
import { prisma } from '../database/prisma.js';
import { ForbiddenError, NotFoundError } from '../utils/errors.js';

export function isPrivilegedOrgRole(auth: AuthContext): boolean {
  return auth.roles.includes('CRM_ADMIN') || auth.roles.includes('SALES_MANAGER');
}

export async function assertLeadAccess(
  auth: AuthContext,
  leadId: string,
  mode: 'READ' | 'WRITE'
) {
  const lead = await prisma.lead.findFirst({
    where: { id: leadId, organizationId: auth.organizationId, deletedAt: null },
  });
  if (!lead) throw new NotFoundError('Lead');

  if (isPrivilegedOrgRole(auth)) return lead;
  if (lead.ownerId === auth.userId) return lead;
  if (auth.roles.includes('MARKETING_USER')) return lead;

  const share = await prisma.recordShare.findUnique({
    where: {
      organizationId_entityType_entityId_sharedWithId: {
        organizationId: auth.organizationId,
        entityType: 'LEAD',
        entityId: leadId,
        sharedWithId: auth.userId,
      },
    },
  });

  if (share && (mode === 'READ' || share.accessLevel === 'WRITE')) {
    return lead;
  }

  throw new ForbiddenError('You do not have access to this lead');
}

export async function assertOpportunityAccess(
  auth: AuthContext,
  opportunityId: string,
  mode: 'READ' | 'WRITE'
) {
  const opp = await prisma.opportunity.findFirst({
    where: { id: opportunityId, organizationId: auth.organizationId, deletedAt: null },
    include: {
      teamMembers: true,
      stage: true,
      pipeline: true,
    },
  });
  if (!opp) throw new NotFoundError('Opportunity');

  if (isPrivilegedOrgRole(auth)) return opp;
  if (opp.ownerId === auth.userId) return opp;

  const teamEntry = opp.teamMembers.find((m) => m.userId === auth.userId);
  if (teamEntry && (mode === 'READ' || teamEntry.accessLevel === 'WRITE')) {
    return opp;
  }

  if (auth.roles.includes('SUPPORT_USER') && mode === 'READ') {
    return opp;
  }

  const share = await prisma.recordShare.findUnique({
    where: {
      organizationId_entityType_entityId_sharedWithId: {
        organizationId: auth.organizationId,
        entityType: 'OPPORTUNITY',
        entityId: opportunityId,
        sharedWithId: auth.userId,
      },
    },
  });

  if (share && (mode === 'READ' || share.accessLevel === 'WRITE')) {
    return opp;
  }

  throw new ForbiddenError('You do not have access to this opportunity');
}

export function applyOpportunityFieldRestrictions<T extends Record<string, unknown>>(
  auth: AuthContext,
  opp: T
): T {
  // Support users can view deal stage/timeline context, while sensitive deal amount & lossReason are masked
  if (auth.roles.includes('SUPPORT_USER') && !isPrivilegedOrgRole(auth) && !auth.roles.includes('SALES_REP')) {
    return {
      ...opp,
      amount: null,
      lossReason: null,
      restrictedFields: ['amount', 'lossReason'],
    };
  }
  return opp;
}
