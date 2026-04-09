const originalEnv = process.env;

beforeEach(() => {
  jest.resetModules();
  process.env = { ...originalEnv };
});

afterAll(() => {
  process.env = originalEnv;
});

test('loads config from environment variables', () => {
  process.env.PORT = '4000';
  process.env.DATABASE_URL = 'postgresql://test';
  process.env.REDIS_URL = 'redis://test:6380';
  process.env.WORKER_CONCURRENCY = '5';
  process.env.RETRY_BASE_DELAY_MS = '2000';
  process.env.RETRY_MAX_DELAY_MS = '60000';
  process.env.JOB_LOCK_DURATION_MS = '15000';
  process.env.JOB_STALL_INTERVAL_MS = '3000';
  process.env.LOG_LEVEL = 'debug';

  const config = require('../../src/config');

  expect(config.port).toBe(4000);
  expect(config.databaseUrl).toBe('postgresql://test');
  expect(config.redisUrl).toBe('redis://test:6380');
  expect(config.workerConcurrency).toBe(5);
  expect(config.retry.baseDelayMs).toBe(2000);
  expect(config.retry.maxDelayMs).toBe(60000);
  expect(config.job.lockDurationMs).toBe(15000);
  expect(config.job.stallIntervalMs).toBe(3000);
  expect(config.logLevel).toBe('debug');
});

test('throws if DATABASE_URL is missing', () => {
  delete process.env.DATABASE_URL;
  process.env.REDIS_URL = 'redis://test:6380';
  expect(() => require('../../src/config')).toThrow('DATABASE_URL is required');
});

test('throws if REDIS_URL is missing', () => {
  process.env.DATABASE_URL = 'postgresql://test';
  delete process.env.REDIS_URL;
  expect(() => require('../../src/config')).toThrow('REDIS_URL is required');
});
