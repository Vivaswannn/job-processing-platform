const { createWorker } = require('./worker');
const workerRepo = require('../db/repositories/workerRepository');
const config = require('../config');
const logger = require('../utils/logger');
const { migrate } = require('../db/migrate');

const HEARTBEAT_INTERVAL_MS = 10_000;
const DEAD_WORKER_THRESHOLD_S = 30;

async function startWorkerPool() {
  await migrate();
  logger.info({ concurrency: config.workerConcurrency }, 'Starting worker pool');

  const workers = [];
  const heartbeatIntervals = [];

  for (let i = 1; i <= config.workerConcurrency; i++) {
    const workerId = `worker-${process.pid}-${i}`;
    await workerRepo.upsert(workerId, 'idle');

    const worker = createWorker(workerId);
    workers.push(worker);

    // Heartbeat: update DB so we can detect crashed workers
    const interval = setInterval(async () => {
      await workerRepo.heartbeat(workerId).catch(() => {});
    }, HEARTBEAT_INTERVAL_MS);
    heartbeatIntervals.push(interval);

    logger.info({ workerId }, 'Worker started');
  }

  // Periodically mark workers with stale heartbeats as dead
  const stalledInterval = setInterval(async () => {
    await workerRepo.markDead(DEAD_WORKER_THRESHOLD_S).catch(() => {});
  }, HEARTBEAT_INTERVAL_MS * 2);

  async function shutdown() {
    logger.info('Shutting down worker pool...');
    heartbeatIntervals.forEach(clearInterval);
    clearInterval(stalledInterval);
    await Promise.all(workers.map(w => w.close()));
    logger.info('Worker pool stopped');
  }

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  return { workers, shutdown };
}

if (require.main === module) {
  startWorkerPool().catch(err => {
    console.error('Worker pool failed to start:', err);
    process.exit(1);
  });
}

module.exports = { startWorkerPool };
