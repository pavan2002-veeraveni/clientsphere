import { Worker } from 'bullmq';
import { logger } from '../config/logger.js';
import { prisma } from '../database/prisma.js';
import { getRedisConnectionOptions } from '../database/redis.js';
import { QUEUE_NAMES } from '../jobs/queues.js';
import { executeRuleForEvent, type AutomationEventPayload } from '../modules/automation/routes.js';
import { processImportJob } from '../modules/imports/routes.js';

export function startWorkers() {
  const connection = getRedisConnectionOptions();

  const importWorker = new Worker(
    QUEUE_NAMES.IMPORTS,
    async (job) => {
      const { importJobId, organizationId, actorId } = job.data as {
        importJobId: string;
        organizationId: string;
        actorId: string;
      };
      logger.info({ jobId: job.id, importJobId }, 'Processing CSV import job');
      await processImportJob(importJobId, organizationId, actorId);
    },
    { connection, concurrency: 2 }
  );

  const automationWorker = new Worker(
    QUEUE_NAMES.AUTOMATION,
    async (job) => {
      const { ruleId, event } = job.data as { ruleId: string; event: AutomationEventPayload };
      logger.info({ jobId: job.id, ruleId, eventType: event.eventType }, 'Executing automation job');
      await executeRuleForEvent(ruleId, event);
    },
    { connection, concurrency: 5 }
  );

  const followUpWorker = new Worker(
    QUEUE_NAMES.FOLLOW_UPS,
    async (job) => {
      const { scheduledJobId, organizationId } = job.data as {
        scheduledJobId: string;
        organizationId: string;
      };
      await prisma.scheduledJob.updateMany({
        where: { id: scheduledJobId, organizationId },
        data: { status: 'COMPLETED', completedAt: new Date(), attempts: { increment: 1 } },
      });
    },
    { connection, concurrency: 3 }
  );

  const workers = [importWorker, automationWorker, followUpWorker];
  for (const w of workers) {
    w.on('failed', (job, err) => {
      logger.error({ queue: w.name, jobId: job?.id, err: err.message }, 'Background worker job failed');
    });
  }

  return workers;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}`) {
  logger.info('Starting ClientSphere BullMQ workers...');
  const workers = startWorkers();
  const shutdown = async () => {
    logger.info('Shutting down BullMQ workers gracefully...');
    await Promise.all(workers.map((w) => w.close()));
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
