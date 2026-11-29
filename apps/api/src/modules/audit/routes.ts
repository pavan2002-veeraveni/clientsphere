import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../database/prisma.js';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { buildPaginationMeta, sendSuccess } from '../../utils/response.js';

const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  actorId: z.string().optional(),
  resourceType: z.string().optional(),
  action: z.string().optional(),
  sensitiveOnly: z
    .string()
    .transform((v) => v === 'true')
    .optional(),
});

export const auditRouter = Router();

auditRouter.use(authenticate, resolveTenant, requirePermission('audit', 'read'));

auditRouter.get('/', validate({ query: auditQuerySchema }), async (req: Request, res: Response) => {
  const q = req.query as unknown as z.infer<typeof auditQuerySchema>;
  const where = {
    organizationId: req.auth!.organizationId,
    ...(q.actorId ? { actorId: q.actorId } : {}),
    ...(q.resourceType ? { resourceType: q.resourceType } : {}),
    ...(q.action ? { action: { contains: q.action, mode: 'insensitive' as const } } : {}),
    ...(q.sensitiveOnly ? { isSensitive: true } : {}),
  };

  const [items, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      include: { actor: { select: { id: true, firstName: true, lastName: true, email: true } } },
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.limit,
      take: q.limit,
    }),
    prisma.auditLog.count({ where }),
  ]);

  sendSuccess(res, 'Audit logs retrieved', items, 200, buildPaginationMeta(q.page, q.limit, total));
});
