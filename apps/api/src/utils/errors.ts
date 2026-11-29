import { ERROR_CODES } from '@clientsphere/api-contracts';
import type { ApiValidationIssue } from '@clientsphere/shared-types';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly errors: ApiValidationIssue[];

  constructor(
    statusCode: number,
    code: string,
    message: string,
    errors: ApiValidationIssue[] = []
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.errors = errors;
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Validation failed', errors: ApiValidationIssue[] = []) {
    super(400, ERROR_CODES.VALIDATION_ERROR, message, errors);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required', code: string = ERROR_CODES.UNAUTHORIZED) {
    super(401, code, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Insufficient permissions', code: string = ERROR_CODES.FORBIDDEN) {
    super(403, code, message);
  }
}

export class TenantIsolationError extends AppError {
  constructor(message = 'Cross-tenant access denied') {
    super(403, ERROR_CODES.TENANT_ISOLATION_VIOLATION, message);
  }
}

export class NotFoundError extends AppError {
  constructor(resource = 'Resource') {
    super(404, ERROR_CODES.NOT_FOUND, `${resource} not found`);
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource conflict', code: string = ERROR_CODES.CONCURRENT_MODIFICATION) {
    super(409, code, message);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = 'Dependent service unavailable') {
    super(503, ERROR_CODES.SERVICE_UNAVAILABLE, message);
  }
}
