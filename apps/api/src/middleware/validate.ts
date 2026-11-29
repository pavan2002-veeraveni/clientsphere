import type { NextFunction, Request, Response } from 'express';
import type { ZodSchema } from 'zod';
import { ValidationError } from '../utils/errors.js';

interface ValidationSchemas {
  body?: ZodSchema;
  query?: ZodSchema;
  params?: ZodSchema;
}

export function validate(schemas: ValidationSchemas) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const issues: Array<{ field?: string; message: string; code?: string }> = [];

    if (schemas.params) {
      const result = schemas.params.safeParse(req.params);
      if (!result.success) {
        for (const issue of result.error.issues) {
          issues.push({
            field: `params.${issue.path.join('.')}`,
            message: issue.message,
            code: issue.code,
          });
        }
      } else {
        req.params = result.data as Record<string, string>;
      }
    }

    if (schemas.query) {
      const result = schemas.query.safeParse(req.query);
      if (!result.success) {
        for (const issue of result.error.issues) {
          issues.push({
            field: `query.${issue.path.join('.')}`,
            message: issue.message,
            code: issue.code,
          });
        }
      } else {
        req.query = result.data as typeof req.query;
      }
    }

    if (schemas.body) {
      const result = schemas.body.safeParse(req.body);
      if (!result.success) {
        for (const issue of result.error.issues) {
          issues.push({
            field: issue.path.join('.') || 'body',
            message: issue.message,
            code: issue.code,
          });
        }
      } else {
        req.body = result.data;
      }
    }

    if (issues.length > 0) {
      next(new ValidationError('Validation failed', issues));
      return;
    }

    next();
  };
}
