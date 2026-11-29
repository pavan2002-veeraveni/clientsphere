import { config as loadDotenv } from 'dotenv';
import path from 'node:path';
import { z } from 'zod';

loadDotenv({ path: path.resolve(process.cwd(), '../../.env') });
loadDotenv();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().default('postgresql://clientsphere:clientsphere@localhost:5432/clientsphere?schema=public'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  JWT_ACCESS_SECRET: z.string().min(16).default('dev-access-secret-change-before-production'),
  JWT_REFRESH_SECRET: z.string().min(16).default('dev-refresh-secret-change-before-production'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  COOKIE_SECURE: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),
  CSRF_SECRET: z.string().min(8).default('dev-csrf-secret'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  INTELLIGENCE_SERVICE_URL: z.string().default('http://localhost:8000'),
  INTELLIGENCE_INTERNAL_TOKEN: z.string().default('dev-internal-service-token'),
  INTELLIGENCE_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  WEBHOOK_SIGNING_SECRET: z.string().default('dev-webhook-hmac-secret'),
  LEAD_CAPTURE_API_KEY: z.string().default('dev-lead-capture-api-key'),
  CREDENTIALS_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/)
    .default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  SANDBOX_MODE: z
    .string()
    .transform((v) => v !== 'false')
    .default('true'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

if (env.NODE_ENV === 'production') {
  const weakDefaults = [
    env.JWT_ACCESS_SECRET.includes('dev-'),
    env.JWT_REFRESH_SECRET.includes('dev-'),
    env.CREDENTIALS_ENCRYPTION_KEY.startsWith('0123456789abcdef'),
  ];
  if (weakDefaults.some(Boolean)) {
    throw new Error('Production environment cannot boot with default development secrets.');
  }
}
