const { Worker } = require('bullmq');
const { createRedisClient } = require('../queue/redisClient');
const config = require('../config');
const jobRepo = require('../db/repositories/jobRepository');
const workerRepo = require('../db/repositories/workerRepository');
const logger = require('../utils/logger');

// Registry: map job type strings to handler functions
const HANDLERS = {
  'example': require('./handlers/exampleHandler'),
  // Add more handlers here as the system grows:
  // 'send-email': require('./handlers/sendEmailHandler'),
};

/**
 * Create and start a single BullMQ Worker.
 * @param {string} workerId  Unique identifier for this worker instance
 */
function createWorker(workerId) {
  const worker = new Worker(
    'jobs',
    async (bullJob) => {
      const { jobId, type, payload } = bullJob.data;
      logger.info({ workerId, jobId, type, attempt: bullJob.attemptsMade + 1 }, 'Job started');

      // Update PG: mark as processing
      await jobRepo.updateStatus(jobId, 'processing', {
        worker_id: workerId,
        attempts: bullJob.attemptsMade + 1,
      });
      await workerRepo.setCurrentJob(workerId, jobId);

      const handler = HANDLERS[type];
      if (!handler) throw new Error(`No handler registered for job type: ${type}`);

      const result = await handler(payload, jobId);

      // Update PG: mark as completed
      await jobRepo.updateStatus(jobId, 'completed', { result });
      await workerRepo.setCurrentJob(workerId, null);

      logger.info({ workerId, jobId }, 'Job completed');
      return result;
    },
    {
      connection: createRedisClient(),
      concurrency: 1,              // Each Worker handles one job at a time
      lockDuration: config.job.lockDurationMs,
      stalledInterval: config.job.stallIntervalMs,
    }
  );

  worker.on('failed', async (bullJob, err) => {
    if (!bullJob) return;
    const { jobId } = bullJob.data;
    const isExhausted = bullJob.attemptsMade >= bullJob.opts.attempts;

    if (isExhausted) {
      logger.error({ workerId, jobId, err: err.message }, 'Job exhausted all retries → failed');
      await jobRepo.updateStatus(jobId, 'failed', {
        last_error: err.message,
        attempts: bullJob.attemptsMade,
      });
    } else {
      logger.warn({ workerId, jobId, attempt: bullJob.attemptsMade, err: err.message }, 'Job attempt failed, will retry');
      await jobRepo.updateStatus(jobId, 'pending', {
        last_error: err.message,
        attempts: bullJob.attemptsMade,
      });
    }
    await workerRepo.setCurrentJob(workerId, null);
  });

  worker.on('error', (err) => {
    logger.error({ workerId, err }, 'Worker error');
  });

  return worker;
}

module.exports = { createWorker };
