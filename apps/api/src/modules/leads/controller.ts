import type { Request, Response } from 'express';
import { LeadStatus } from '@prisma/client';
import { buildPaginationMeta, sendSuccess } from '../../utils/response.js';
import { leadsService } from './service.js';

export class LeadsController {
  async list(req: Request, res: Response) {
    const { page, limit, search, sortBy, sortOrder } = req.query as unknown as {
      page: number;
      limit: number;
      search?: string;
      sortBy?: string;
      sortOrder: 'asc' | 'desc';
    };
    const status = req.query.status as LeadStatus | undefined;
    const ownerId = typeof req.query.ownerId === 'string' ? req.query.ownerId : undefined;

    const { items, total } = await leadsService.list(req.auth!, {
      page,
      limit,
      search,
      sortBy,
      sortOrder,
      status,
      ownerId,
    });
    sendSuccess(res, 'Leads retrieved successfully', items, 200, buildPaginationMeta(page, limit, total));
  }

  async create(req: Request, res: Response) {
    const lead = await leadsService.create(req.auth!, req.body, req.requestId);
    sendSuccess(res, 'Lead created successfully', lead, 201);
  }

  async getById(req: Request, res: Response) {
    const lead = await leadsService.getById(req.auth!, String(req.params.id));
    sendSuccess(res, 'Lead retrieved successfully', lead);
  }

  async update(req: Request, res: Response) {
    const updated = await leadsService.update(req.auth!, String(req.params.id), req.body, req.requestId);
    sendSuccess(res, 'Lead updated successfully', updated);
  }

  async remove(req: Request, res: Response) {
    await leadsService.remove(req.auth!, String(req.params.id), req.requestId);
    sendSuccess(res, 'Lead deleted successfully', null);
  }

  async assign(req: Request, res: Response) {
    const updated = await leadsService.assign(
      req.auth!,
      String(req.params.id),
      req.body.ownerId,
      req.requestId
    );
    sendSuccess(res, 'Lead assigned successfully', updated);
  }

  async convert(req: Request, res: Response) {
    const conversion = await leadsService.convert(
      req.auth!,
      String(req.params.id),
      req.body,
      req.requestId
    );
    sendSuccess(res, 'Lead converted successfully', conversion);
  }

  async getActivities(req: Request, res: Response) {
    const activities = await leadsService.getActivities(req.auth!, String(req.params.id));
    sendSuccess(res, 'Lead activities retrieved', activities);
  }
}

export const leadsController = new LeadsController();
