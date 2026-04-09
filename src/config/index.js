require('dotenv').config();

// Throws if env var is missing or whitespace-only
function required(name) {
  const val = (process.env[name] ?? '').trim();
  if (!val) throw new Error(`${name} is required`);
  return val;
}

// Returns env var or a default value
function optional(name, defaultValue) {
  return process.env[name] ?? defaultValue;
}

// Parses env var as integer, throws if not a valid number
function requiredInt(name, defaultValue) {
  const raw = process.env[name] ?? defaultValue;
  const num = parseInt(raw, 10);
  if (isNaN(num)) throw new Error(`${name} must be a valid integer, got: ${raw}`);
  return num;
}

module.exports = {
  port: requiredInt('PORT', '3000'),
  nodeEnv: optional('NODE_ENV', 'development'),
  logLevel: optional('LOG_LEVEL', 'info'),
  databaseUrl: required('DATABASE_URL'),
  redisUrl: required('REDIS_URL'),
  workerConcurrency: requiredInt('WORKER_CONCURRENCY', '3'),
  job: {
    lockDurationMs: requiredInt('JOB_LOCK_DURATION_MS', '30000'),
    stallIntervalMs: requiredInt('JOB_STALL_INTERVAL_MS', '5000'),
  },
  retry: {
    baseDelayMs: requiredInt('RETRY_BASE_DELAY_MS', '1000'),
    maxDelayMs: requiredInt('RETRY_MAX_DELAY_MS', '30000'),
  },
};
