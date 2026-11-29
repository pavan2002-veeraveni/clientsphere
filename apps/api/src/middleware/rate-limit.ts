import rateLimit from 'express-rate-limit';
import { ERROR_CODES } from '@clientsphere/api-contracts';
import { env } from '../config/env.js';

export const apiRateLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      message: 'Too many requests; please retry shortly.',
      code: ERROR_CODES.RATE_LIMITED,
      errors: [],
      requestId: req.requestId,
    });
  },
});

export const authRateLimiter = rateLimit({
  windowMs: 60_000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      message: 'Too many authentication attempts; please wait before retrying.',
      code: ERROR_CODES.RATE_LIMITED,
      errors: [],
      requestId: req.requestId,
    });
  },
});
