// Mock the queue so unit tests don't need Redis
jest.mock('../../src/queue/jobQueue', () => ({
  enqueue: jest.fn().mockResolvedValue(undefined),
  remove:  jest.fn().mockResolvedValue(true),
}));

const { setupTestDb, cleanDb, closeDb } = require('../helpers/testDb');
const jobService = require('../../src/services/jobService');
const jobRepo = require('../../src/db/repositories/jobRepository');

beforeAll(async () => setupTestDb());
afterEach(async () => { await cleanDb(); jest.clearAllMocks(); });
afterAll(async () => closeDb());

const payload = { idempotency_key: 'k1', type: 'email', payload: {}, priority: 0, max_retries: 3 };

test('enqueue creates job in postgres and calls queue.enqueue', async () => {
  const { enqueue } = require('../../src/queue/jobQueue');
  const job = await jobService.enqueue(payload);
  expect(job.status).toBe('pending');
  expect(enqueue).toHaveBeenCalledWith(
    job.id, 'email', {},
    expect.objectContaining({ priority: 0, maxRetries: 3 })
  );
});

test('enqueue returns existing job if idempotency_key exists', async () => {
  const { enqueue } = require('../../src/queue/jobQueue');
  await jobService.enqueue(payload);
  const second = await jobService.enqueue({ ...payload, idempotency_key: 'k1' });
  expect(enqueue).toHaveBeenCalledTimes(1); // second call does not enqueue again
  expect(second.idempotency_key).toBe('k1');
});

test('getById returns the job', async () => {
  const job = await jobService.enqueue(payload);
  const found = await jobService.getById(job.id);
  expect(found.id).toBe(job.id);
});

test('getById throws 404 error if not found', async () => {
  await expect(jobService.getById('00000000-0000-0000-0000-000000000000'))
    .rejects.toMatchObject({ statusCode: 404 });
});

test('cancel sets status to cancelled for pending jobs', async () => {
  const job = await jobService.enqueue(payload);
  const cancelled = await jobService.cancel(job.id);
  expect(cancelled.status).toBe('cancelled');
});

test('cancel throws 409 for non-pending jobs', async () => {
  const job = await jobService.enqueue(payload);
  await jobRepo.updateStatus(job.id, 'processing');
  await expect(jobService.cancel(job.id)).rejects.toMatchObject({ statusCode: 409 });
});

test('list returns paginated results', async () => {
  await jobService.enqueue({ ...payload, idempotency_key: 'k2' });
  const result = await jobService.list({ limit: 10, offset: 0 });
  expect(result.jobs.length).toBeGreaterThan(0);
  expect(result.total).toBeGreaterThan(0);
});
