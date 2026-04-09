const { setupTestDb, cleanDb, closeDb } = require('../helpers/testDb');
const workerRepo = require('../../src/db/repositories/workerRepository');
const { query } = require('../../src/db/pgClient');

beforeAll(async () => setupTestDb());
afterEach(async () => cleanDb());
afterAll(async () => closeDb());

test('upsert creates a new worker', async () => {
  const worker = await workerRepo.upsert('worker-1', 'idle');
  expect(worker.id).toBe('worker-1');
  expect(worker.status).toBe('idle');
});

test('upsert updates an existing worker status', async () => {
  await workerRepo.upsert('worker-1', 'idle');
  const updated = await workerRepo.upsert('worker-1', 'busy');
  expect(updated.status).toBe('busy');
});

test('heartbeat updates last_heartbeat', async () => {
  await workerRepo.upsert('worker-1', 'idle');
  const before = new Date();
  await workerRepo.heartbeat('worker-1');
  const worker = await workerRepo.findById('worker-1');
  expect(new Date(worker.last_heartbeat).getTime()).toBeGreaterThanOrEqual(before.getTime() - 100);
});

test('listAll returns all workers', async () => {
  await workerRepo.upsert('worker-1', 'idle');
  await workerRepo.upsert('worker-2', 'busy');
  const workers = await workerRepo.listAll();
  expect(workers.length).toBe(2);
});

test('markDead marks workers that missed heartbeat', async () => {
  await workerRepo.upsert('worker-1', 'idle');
  // Set last_heartbeat to 60 seconds ago
  await query(`UPDATE workers SET last_heartbeat = NOW() - INTERVAL '60 seconds' WHERE id = $1`, ['worker-1']);
  await workerRepo.markDead(30); // 30-second threshold
  const worker = await workerRepo.findById('worker-1');
  expect(worker.status).toBe('dead');
});
