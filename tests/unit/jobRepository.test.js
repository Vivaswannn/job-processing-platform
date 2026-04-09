const { setupTestDb, cleanDb, closeDb } = require('../helpers/testDb');
const jobRepo = require('../../src/db/repositories/jobRepository');

beforeAll(async () => setupTestDb());
afterEach(async () => cleanDb());
afterAll(async () => closeDb());

const sample = {
  idempotency_key: 'test-key-1',
  type: 'send-email',
  payload: { to: 'a@b.com' },
  priority: 5,
  max_retries: 3,
};

test('create returns a job with id and status pending', async () => {
  const job = await jobRepo.create(sample);
  expect(job.id).toBeDefined();
  expect(job.status).toBe('pending');
  expect(job.type).toBe('send-email');
  expect(job.priority).toBe(5);
});

test('findById returns the created job', async () => {
  const job = await jobRepo.create(sample);
  const found = await jobRepo.findById(job.id);
  expect(found.id).toBe(job.id);
  expect(found.idempotency_key).toBe('test-key-1');
});

test('findByIdempotencyKey returns null if not found', async () => {
  const found = await jobRepo.findByIdempotencyKey('nonexistent');
  expect(found).toBeNull();
});

test('findByIdempotencyKey returns existing job', async () => {
  const job = await jobRepo.create(sample);
  const found = await jobRepo.findByIdempotencyKey('test-key-1');
  expect(found.id).toBe(job.id);
});

test('updateStatus sets status and timestamps', async () => {
  const job = await jobRepo.create(sample);
  const updated = await jobRepo.updateStatus(job.id, 'processing', { worker_id: 'w1' });
  expect(updated.status).toBe('processing');
  expect(updated.worker_id).toBe('w1');
  expect(updated.started_at).toBeTruthy();
});

test('list returns jobs filtered by status', async () => {
  await jobRepo.create(sample);
  await jobRepo.create({ ...sample, idempotency_key: 'key-2' });
  const result = await jobRepo.list({ status: 'pending', limit: 10, offset: 0 });
  expect(result.jobs.length).toBe(2);
  expect(result.total).toBe(2);
});

test('countByStatus returns counts per status', async () => {
  await jobRepo.create(sample);
  const counts = await jobRepo.countByStatus();
  expect(counts.pending).toBe(1);
  expect(counts.processing).toBe(0);
  expect(counts.completed).toBe(0);
  expect(counts.failed).toBe(0);
  expect(counts.cancelled).toBe(0);
});
