const { Queue } = require('bullmq');
const { createRedisClient } = require('./redisClient');
const config = require('../config');

let _queue;

function getQueue() {
  if (!_queue) {
    _queue = new Queue('jobs', {
      connection: createRedisClient(),
      defaultJobOptions: {
        removeOnComplete: { count: 1000 }, // keep last 1000 completed in Redis
        removeOnFail: { count: 500 },
      },
    });
  }
  return _queue;
}

/**
 * Add a job to the Redis queue.
 * @param {string} jobId        PostgreSQL UUID — used as BullMQ job ID
 * @param {string} type         Job type / handler name
 * @param {object} payload      Arbitrary data
 * @param {object} options
 * @param {number} options.priority     Higher = more urgent (BullMQ uses lower number = higher priority, so we negate)
 * @param {number} options.maxRetries
 * @param {Date|null} options.scheduledAt
 */
async function enqueue(jobId, type, payload, { priority = 0, maxRetries = 3, scheduledAt = null } = {}) {
  const delay = scheduledAt ? Math.max(0, scheduledAt.getTime() - Date.now()) : 0;

  await getQueue().add(
    type,
    { jobId, type, payload },
    {
      jobId,                   // idempotent BullMQ job ID
      priority: -priority,     // BullMQ: lower number = higher priority, so negate
      delay,
      attempts: maxRetries + 1,
      backoff: {
        type: 'exponential',
        delay: config.retry.baseDelayMs,
      },
    }
  );
}

/**
 * Remove a job from the Redis queue (for cancellation).
 * Returns true if the job was found and removed.
 */
async function remove(jobId) {
  const job = await getQueue().getJob(jobId);
  if (!job) return false;
  await job.remove();
  return true;
}

async function getQueueCounts() {
  const queue = getQueue();
  const [waiting, active, delayed, failed] = await Promise.all([
    queue.getWaitingCount(),
    queue.getActiveCount(),
    queue.getDelayedCount(),
    queue.getFailedCount(),
  ]);
  return { waiting, active, delayed, failed };
}

async function close() {
  if (_queue) {
    await _queue.close();
    _queue = null;
  }
}

module.exports = { getQueue, enqueue, remove, getQueueCounts, close };
