const { setupTestDb, cleanDb, closeDb } = require('../helpers/testDb');
const { query } = require('../../src/db/pgClient');

beforeAll(async () => setupTestDb());
afterEach(async () => cleanDb());
afterAll(async () => closeDb());

test('migrations create jobs table', async () => {
  const result = await query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'jobs'
    ORDER BY column_name
  `);
  const cols = result.rows.map(r => r.column_name);
  expect(cols).toContain('id');
  expect(cols).toContain('idempotency_key');
  expect(cols).toContain('status');
  expect(cols).toContain('payload');
});

test('migrations create workers table', async () => {
  const result = await query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'workers'
    ORDER BY column_name
  `);
  const cols = result.rows.map(r => r.column_name);
  expect(cols).toContain('id');
  expect(cols).toContain('status');
  expect(cols).toContain('last_heartbeat');
});
