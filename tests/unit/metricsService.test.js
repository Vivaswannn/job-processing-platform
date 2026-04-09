jest.mock('../../src/queue/jobQueue', () => ({
  getQueueCounts: jest.fn().mockResolvedValue({ waiting: 5, active: 2, delayed: 1, failed: 0 }),
}));

jest.mock('../../src/db/repositories/jobRepository', () => ({
  countByStatus: jest.fn().mockResolvedValue({ pending: 5, processing: 2, completed: 100, failed: 3, cancelled: 1 }),
  countCompletedSince: jest.fn().mockResolvedValue(40),
  countFailedSince: jest.fn().mockResolvedValue(2),
}));

jest.mock('../../src/db/repositories/workerRepository', () => ({
  countByStatus: jest.fn().mockResolvedValue({ idle: 1, busy: 2, dead: 0 }),
  listAll: jest.fn().mockResolvedValue([
    { id: 'w1', status: 'idle', current_job_id: null, last_heartbeat: new Date() },
    { id: 'w2', status: 'busy', current_job_id: 'uuid', last_heartbeat: new Date() },
  ]),
}));

const metricsService = require('../../src/services/metricsService');

test('getMetrics returns queue, worker counts, and throughput', async () => {
  const metrics = await metricsService.getMetrics();
  expect(metrics.queue.pending).toBe(5);
  expect(metrics.queue.processing).toBe(2);
  expect(metrics.workers.busy).toBe(2);
  expect(metrics.throughput.completed_last_hour).toBe(40);
  expect(metrics.throughput.failed_last_hour).toBe(2);
});

test('getWorkers returns list of workers', async () => {
  const workers = await metricsService.getWorkers();
  expect(workers.length).toBe(2);
});
