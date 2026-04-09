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
  process.env.DATABASE_URL = '';
  process.env.REDIS_URL = 'redis://test:6380';
  expect(() => require('../../src/config')).toThrow('DATABASE_URL is required');
});

test('throws if REDIS_URL is missing', () => {
  process.env.DATABASE_URL = 'postgresql://test';
  process.env.REDIS_URL = '';
  expect(() => require('../../src/config')).toThrow('REDIS_URL is required');
});

test('throws if DATABASE_URL is whitespace only', () => {
  process.env.DATABASE_URL = '   ';
  process.env.REDIS_URL = 'redis://test';
  expect(() => require('../../src/config')).toThrow('DATABASE_URL is required');
});

test('throws if PORT is not a valid integer', () => {
  process.env.DATABASE_URL = 'postgresql://test';
  process.env.REDIS_URL = 'redis://test';
  process.env.PORT = 'not-a-number';
  expect(() => require('../../src/config')).toThrow('PORT must be a valid integer');
});

test('uses default values when optional env vars are not set', () => {
  process.env.DATABASE_URL = 'postgresql://test';
  process.env.REDIS_URL = 'redis://test';
  delete process.env.PORT;
  delete process.env.NODE_ENV;
  delete process.env.LOG_LEVEL;
  delete process.env.WORKER_CONCURRENCY;

  const config = require('../../src/config');

  expect(config.port).toBe(3000);
  expect(config.nodeEnv).toBe('development');
  expect(config.logLevel).toBe('info');
  expect(config.workerConcurrency).toBe(3);
  expect(config.retry.baseDelayMs).toBe(1000);
  expect(config.retry.maxDelayMs).toBe(30000);
});
