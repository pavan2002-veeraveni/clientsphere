import { Queue } from 'bullmq';
import { getRedisConnectionOptions } from '../database/redis.js';
import { logger } from '../config/logger.js';

export const QUEUE_NAMES = {
  IMPORTS: 'clientsphere-imports',
  AUTOMATION: 'clientsphere-automation',
  INTEGRATIONS: 'clientsphere-integrations',
  FOLLOW_UPS: 'clientsphere-follow-ups',
} as const;

let queues: Record<keyof typeof QUEUE_NAMES, Queue> | null = null;

function createQueues() {
  const connection = getRedisConnectionOptions();
  return {
    IMPORTS: new Queue(QUEUE_NAMES.IMPORTS, {
      connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 200,
        removeOnFail: 500,
      },
    }),
    AUTOMATION: new Queue(QUEUE_NAMES.AUTOMATION, {
      connection,
      defaultJobOptions: {
        attempts: 4,
        backoff: { type: 'exponential', delay: 1500 },
        removeOnComplete: 500,
        removeOnFail: 1000,
      },
    }),
    INTEGRATIONS: new Queue(QUEUE_NAMES.INTEGRATIONS, {
      connection,
      defaultJobOptions: {
        attempts: 4,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 300,
        removeOnFail: 500,
      },
    }),
    FOLLOW_UPS: new Queue(QUEUE_NAMES.FOLLOW_UPS, {
      connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 3000 },
        removeOnComplete: 200,
        removeOnFail: 500,
      },
    }),
  };
}

export function getQueues() {
  if (!queues) {
    queues = createQueues();
  }
  return queues;
}

export async function safeEnqueue<T>(
  queueKey: keyof typeof QUEUE_NAMES,
  jobName: string,
  data: T,
  opts?: { delay?: number; jobId?: string }
): Promise<{ queued: boolean; jobId?: string; reason?: string }> {
  try {
    const q = getQueues()[queueKey];
    const job = await Promise.race([
      q.add(jobName, data, opts),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Redis queue timeout')), 1500)
      ),
    ]);
    return { queued: true, jobId: job.id };
  } catch (err) {
    logger.warn({ err, queueKey, jobName }, 'BullMQ enqueue deferred or skipped (Redis unavailable)');
    return { queued: false, reason: err instanceof Error ? err.message : 'Queue unavailable' };
  }
}
