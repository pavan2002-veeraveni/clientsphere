import { Router } from 'express';
import {
  assignLeadSchema,
  convertLeadSchema,
  createLeadSchema,
  paginationQuerySchema,
  updateLeadSchema,
} from '@clientsphere/validation';
import { authenticate, requirePermission, resolveTenant } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { leadsController } from './controller.js';

export const leadsRouter = Router();
leadsRouter.use(authenticate, resolveTenant);

leadsRouter.get(
  '/',
  requirePermission('leads', 'read'),
  validate({ query: paginationQuerySchema }),
  (req, res) => leadsController.list(req, res)
);

leadsRouter.post(
  '/',
  requirePermission('leads', 'create'),
  validate({ body: createLeadSchema }),
  (req, res) => leadsController.create(req, res)
);

leadsRouter.get('/:id', requirePermission('leads', 'read'), (req, res) =>
  leadsController.getById(req, res)
);

leadsRouter.patch(
  '/:id',
  requirePermission('leads', 'update'),
  validate({ body: updateLeadSchema }),
  (req, res) => leadsController.update(req, res)
);

leadsRouter.delete('/:id', requirePermission('leads', 'delete'), (req, res) =>
  leadsController.remove(req, res)
);

leadsRouter.post(
  '/:id/assign',
  requirePermission('leads', 'assign'),
  validate({ body: assignLeadSchema }),
  (req, res) => leadsController.assign(req, res)
);

leadsRouter.post(
  '/:id/convert',
  requirePermission('leads', 'convert'),
  validate({ body: convertLeadSchema }),
  (req, res) => leadsController.convert(req, res)
);

leadsRouter.get('/:id/activities', requirePermission('leads', 'read'), (req, res) =>
  leadsController.getActivities(req, res)
);
