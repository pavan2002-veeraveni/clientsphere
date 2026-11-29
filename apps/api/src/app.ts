import 'express-async-errors';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import swaggerUi from 'swagger-ui-express';
import { ERROR_CODES } from '@clientsphere/api-contracts';
import { env } from './config/env.js';
import { openApiSpec } from './config/openapi.js';
import { checkDatabaseHealth } from './database/prisma.js';
import { checkRedisHealth } from './database/redis.js';
import { requestIdMiddleware } from './middleware/request-id.js';
import { apiRateLimiter } from './middleware/rate-limit.js';
import { errorHandler } from './middleware/error-handler.js';
import { authRouter } from './modules/auth/routes.js';
import { leadsRouter } from './modules/leads/routes.js';
import { contactsRouter } from './modules/contacts/routes.js';
import { companiesRouter } from './modules/companies/routes.js';
import { opportunitiesRouter } from './modules/opportunities/routes.js';
import { pipelinesRouter } from './modules/pipelines/routes.js';
import { activitiesRouter } from './modules/activities/routes.js';
import { tasksRouter } from './modules/tasks/routes.js';
import { importsRouter } from './modules/imports/routes.js';
import { deduplicationRouter } from './modules/deduplication/routes.js';
import { automationRouter } from './modules/automation/routes.js';
import { analyticsRouter } from './modules/analytics/routes.js';
import { forecastingRouter } from './modules/forecasting/routes.js';
import { integrationsRouter } from './modules/integrations/routes.js';
import { auditRouter } from './modules/audit/routes.js';
import { organizationsRouter } from './modules/organizations/routes.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
      credentials: true,
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '6mb' }));
  app.use(requestIdMiddleware);
  app.use('/api/v1', apiRateLimiter);

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok', service: 'clientsphere-api' });
  });

  app.get('/ready', async (_req, res) => {
    const [dbOk, redisOk] = await Promise.all([checkDatabaseHealth(), checkRedisHealth()]);
    const statusCode = dbOk ? 200 : 503;
    res.status(statusCode).json({
      status: dbOk ? 'ready' : 'degraded',
      dependencies: {
        postgres: dbOk ? 'up' : 'down',
        redis: redisOk ? 'up' : 'down',
      },
    });
  });

  app.get('/metrics', (_req, res) => {
    const mem = process.memoryUsage();
    res.type('text/plain').send(
      [
        `clientsphere_api_uptime_seconds ${Math.floor(process.uptime())}`,
        `clientsphere_api_rss_bytes ${mem.rss}`,
        `clientsphere_api_heap_used_bytes ${mem.heapUsed}`,
      ].join('\n')
    );
  });

  app.get('/api-docs.json', (_req, res) => {
    res.json(openApiSpec);
  });
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  const v1 = express.Router();
  v1.use('/auth', authRouter);
  v1.use('/leads', leadsRouter);
  v1.use('/contacts', contactsRouter);
  v1.use('/companies', companiesRouter);
  v1.use('/opportunities', opportunitiesRouter);
  v1.use('/pipelines', pipelinesRouter);
  v1.use('/activities', activitiesRouter);
  v1.use('/tasks', tasksRouter);
  v1.use('/imports', importsRouter);
  v1.use('/deduplication', deduplicationRouter);
  v1.use('/automation', automationRouter);
  v1.use('/analytics', analyticsRouter);
  v1.use('/forecasting', forecastingRouter);
  v1.use('/integrations', integrationsRouter);
  v1.use('/audit', auditRouter);
  v1.use('/organizations', organizationsRouter);

  app.use('/api/v1', v1);

  app.use((req, res) => {
    res.status(404).json({
      success: false,
      message: `Route ${req.method} ${req.originalUrl} not found`,
      code: ERROR_CODES.NOT_FOUND,
      errors: [],
      requestId: req.requestId,
    });
  });

  app.use(errorHandler);

  return app;
}
