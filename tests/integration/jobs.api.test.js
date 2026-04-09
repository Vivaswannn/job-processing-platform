const request = require('supertest');
const { createServer } = require('../../src/api/server');
const { setupTestDb, cleanDb, closeDb } = require('../helpers/testDb');
const { flushQueue, closeQueue } = require('../helpers/testQueue');

let app;

beforeAll(async () => {
  await setupTestDb();
  app = createServer();
});

afterEach(async () => {
  await cleanDb();
  await flushQueue();
});

afterAll(async () => {
  await closeDb();
  await closeQueue();
});

const validJob = {
  type: 'example',
  idempotency_key: 'test-idem-1',
  payload: { to: 'a@b.com' },
  priority: 5,
  max_retries: 2,
};

test('POST /api/jobs creates a job and returns 201', async () => {
  const res = await request(app).post('/api/jobs').send(validJob);
  expect(res.status).toBe(201);
  expect(res.body.status).toBe('pending');
  expect(res.body.id).toBeDefined();
  expect(res.body.idempotency_key).toBe('test-idem-1');
});

test('POST /api/jobs returns same job on duplicate idempotency_key', async () => {
  const first  = await request(app).post('/api/jobs').send(validJob);
  const second = await request(app).post('/api/jobs').send({ ...validJob, priority: 99 });
  expect(second.body.id).toBe(first.body.id);
  expect(second.body.priority).toBe(5); // original priority, not 99
});

test('POST /api/jobs returns 400 for missing type', async () => {
  const res = await request(app).post('/api/jobs').send({ idempotency_key: 'k1' });
  expect(res.status).toBe(400);
  expect(res.body.error).toBe('Validation failed');
});

test('GET /api/jobs returns list with total', async () => {
  await request(app).post('/api/jobs').send(validJob);
  const res = await request(app).get('/api/jobs');
  expect(res.status).toBe(200);
  expect(res.body.jobs.length).toBe(1);
  expect(res.body.total).toBe(1);
});

test('GET /api/jobs?status=failed returns empty when no failed jobs', async () => {
  await request(app).post('/api/jobs').send(validJob);
  const res = await request(app).get('/api/jobs?status=failed');
  expect(res.body.jobs.length).toBe(0);
});

test('GET /api/jobs/:id returns the job', async () => {
  const created = await request(app).post('/api/jobs').send(validJob);
  const res = await request(app).get(`/api/jobs/${created.body.id}`);
  expect(res.status).toBe(200);
  expect(res.body.id).toBe(created.body.id);
});

test('GET /api/jobs/:id returns 404 for unknown id', async () => {
  const res = await request(app).get('/api/jobs/00000000-0000-0000-0000-000000000000');
  expect(res.status).toBe(404);
});

test('DELETE /api/jobs/:id cancels a pending job', async () => {
  const created = await request(app).post('/api/jobs').send(validJob);
  const res = await request(app).delete(`/api/jobs/${created.body.id}`);
  expect(res.status).toBe(200);
  expect(res.body.status).toBe('cancelled');
});

test('GET /health returns ok when services are up', async () => {
  const res = await request(app).get('/health');
  expect(res.status).toBe(200);
  expect(res.body.status).toBe('ok');
});

test('GET /api/metrics returns queue and worker counts', async () => {
  await request(app).post('/api/jobs').send(validJob);
  const res = await request(app).get('/api/metrics');
  expect(res.status).toBe(200);
  expect(res.body.queue).toBeDefined();
  expect(res.body.workers).toBeDefined();
  expect(res.body.throughput).toBeDefined();
});
