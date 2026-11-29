import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '@clientsphere/api-contracts';
import { ZodError } from 'zod';
import { logger } from '../config/logger.js';
import { AppError } from '../utils/errors.js';

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      message: err.message,
      code: err.code,
      errors: err.errors,
      requestId: req.requestId,
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      success: false,
      message: 'Validation failed',
      code: ERROR_CODES.VALIDATION_ERROR,
      errors: err.issues.map((i) => ({
        field: i.path.join('.'),
        message: i.message,
        code: i.code,
      })),
      requestId: req.requestId,
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientInitializationError) {
    logger.error({ err, requestId: req.requestId }, 'Database initialization/connection error');
    res.status(503).json({
      success: false,
      message: 'Database is unavailable or not initialized. Check DATABASE_URL and migrations.',
      code: ERROR_CODES.SERVICE_UNAVAILABLE,
      errors: [],
      requestId: req.requestId,
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      res.status(409).json({
        success: false,
        message: 'A record with matching unique attributes already exists',
        code: ERROR_CODES.DUPLICATE_RECORD,
        errors: [],
        requestId: req.requestId,
      });
      return;
    }
    if (err.code === 'P2025') {
      res.status(404).json({
        success: false,
        message: 'Requested record was not found',
        code: ERROR_CODES.NOT_FOUND,
        errors: [],
        requestId: req.requestId,
      });
      return;
    }
  }

  logger.error({ err, requestId: req.requestId }, 'Unhandled server error');

  res.status(500).json({
    success: false,
    message: 'An unexpected internal error occurred',
    code: ERROR_CODES.INTERNAL_ERROR,
    errors: [],
    requestId: req.requestId,
  });
}
