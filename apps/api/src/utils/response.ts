import type { Response } from 'express';
import type { ApiSuccessResponse, PaginationMeta } from '@clientsphere/shared-types';

export function sendSuccess<T, M = PaginationMeta | null>(
  res: Response,
  message: string,
  data: T,
  statusCode = 200,
  meta: M = null as M
): Response<ApiSuccessResponse<T, M>> {
  return res.status(statusCode).json({
    success: true,
    message,
    data,
    meta,
  });
}

export function buildPaginationMeta(page: number, limit: number, total: number): PaginationMeta {
  return {
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}
