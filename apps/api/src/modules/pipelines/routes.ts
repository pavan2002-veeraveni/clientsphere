import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { createPipelineSchema } from '@clientsphere/validation';
import { prisma } from '../../database/prisma.js';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { NotFoundError } from '../../utils/errors.js';
import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../audit/service.js';

export const pipelinesRouter = Router();
pipelinesRouter.use(authenticate, resolveTenant);

pipelinesRouter.get('/', requirePermission('pipelines', 'read'), async (req: Request, res: Response) => {
  const pipelines = await prisma.pipeline.findMany({
    where: { organizationId: req.auth!.organizationId, isActive: true },
    include: { stages: { orderBy: { position: 'asc' } } },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
  });
  sendSuccess(res, 'Pipelines retrieved', pipelines);
});

pipelinesRouter.post(
  '/',
  requirePermission('pipelines', 'manage'),
  validate({ body: createPipelineSchema }),
  async (req: Request, res: Response) => {
    const orgId = req.auth!.organizationId;
    const body = req.body as z.infer<typeof createPipelineSchema>;

    const pipeline = await prisma.$transaction(async (tx) => {
      if (body.isDefault) {
        await tx.pipeline.updateMany({
          where: { organizationId: orgId },
          data: { isDefault: false },
        });
      }
      const created = await tx.pipeline.create({
        data: {
          organizationId: orgId,
          name: body.name,
          description: body.description,
          isDefault: body.isDefault,
          stages: {
            create: body.stages.map((s) => ({
              organizationId: orgId,
              ...s,
            })),
          },
        },
        include: { stages: { orderBy: { position: 'asc' } } },
      });
      await recordAudit(
        {
          organizationId: orgId,
          actorId: req.auth!.userId,
          action: 'PIPELINE_CREATED',
          resourceType: 'PIPELINE',
          resourceId: created.id,
          requestId: req.requestId,
        },
        tx
      );
      return created;
    });

    sendSuccess(res, 'Pipeline created', pipeline, 201);
  }
);

const updateStageSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  probability: z.number().int().min(0).max(100).optional(),
  color: z.string().optional(),
});

pipelinesRouter.patch(
  '/:pipelineId/stages/:stageId',
  requirePermission('pipelines', 'manage'),
  validate({ body: updateStageSchema }),
  async (req: Request, res: Response) => {
    const stage = await prisma.pipelineStage.findFirst({
      where: {
        id: String(req.params.stageId),
        pipelineId: String(req.params.pipelineId),
        organizationId: req.auth!.organizationId,
      },
    });
    if (!stage) throw new NotFoundError('Pipeline stage');
    const updated = await prisma.pipelineStage.update({
      where: { id: stage.id },
      data: req.body,
    });
    sendSuccess(res, 'Stage updated', updated);
  }
);
