const jobRepo = require('../db/repositories/jobRepository');
const queue = require('../queue/jobQueue');

function createError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

async function enqueue({ idempotency_key, type, payload, priority, max_retries, scheduled_at }) {
  // Idempotency: return existing job without re-enqueuing
  const existing = await jobRepo.findByIdempotencyKey(idempotency_key);
  if (existing) return existing;

  const job = await jobRepo.create({ idempotency_key, type, payload, priority, max_retries, scheduled_at });

  await queue.enqueue(job.id, type, payload, {
    priority: job.priority,
    maxRetries: job.max_retries,
    scheduledAt: job.scheduled_at ? new Date(job.scheduled_at) : null,
  });

  return job;
}

async function getById(id) {
  const job = await jobRepo.findById(id);
  if (!job) throw createError(`Job ${id} not found`, 404);
  return job;
}

async function list({ status, type, limit, offset }) {
  return jobRepo.list({ status, type, limit, offset });
}

async function cancel(id) {
  const job = await getById(id);

  if (job.status !== 'pending') {
    throw createError(`Cannot cancel job in status: ${job.status}`, 409);
  }

  // Remove from Redis queue (may already be gone if picked up — that's ok)
  await queue.remove(id).catch(() => {});

  return jobRepo.updateStatus(id, 'cancelled');
}

module.exports = { enqueue, getById, list, cancel };
