import { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma.js';

export interface AuditEntryInput {
  organizationId: string;
  actorId?: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  requestId?: string;
  ipAddress?: string;
  userAgent?: string;
  changes?: Record<string, unknown>;
  isSensitive?: boolean;
}

export async function recordAudit(
  entry: AuditEntryInput,
  tx?: Prisma.TransactionClient
): Promise<void> {
  const db = tx ?? prisma;
  await db.auditLog.create({
    data: {
      organizationId: entry.organizationId,
      actorId: entry.actorId ?? null,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId,
      requestId: entry.requestId ?? null,
      ipAddress: entry.ipAddress ?? null,
      userAgent: entry.userAgent ?? null,
      changes: (entry.changes ?? {}) as Prisma.InputJsonValue,
      isSensitive: entry.isSensitive ?? false,
    },
  });
}
