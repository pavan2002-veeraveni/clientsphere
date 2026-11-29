import pino from 'pino';
import { env } from './env.js';

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-api-key"]',
      '*.password',
      '*.passwordHash',
      '*.token',
      '*.refreshToken',
      '*.accessToken',
      '*.secret',
      '*.encryptedPayload',
    ],
    censor: '[REDACTED]',
  },
  base: {
    service: 'clientsphere-api',
    env: env.NODE_ENV,
  },
});
