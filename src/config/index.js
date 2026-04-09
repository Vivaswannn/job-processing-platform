function required(name) {
  const val = process.env[name];
  if (!val) throw new Error(`${name} is required`);
  return val;
}

function optional(name, defaultValue) {
  return process.env[name] ?? defaultValue;
}

module.exports = {
  port: parseInt(optional('PORT', '3000'), 10),
  nodeEnv: optional('NODE_ENV', 'development'),
  logLevel: optional('LOG_LEVEL', 'info'),
  databaseUrl: required('DATABASE_URL'),
  redisUrl: required('REDIS_URL'),
  workerConcurrency: parseInt(optional('WORKER_CONCURRENCY', '3'), 10),
  job: {
    lockDurationMs: parseInt(optional('JOB_LOCK_DURATION_MS', '30000'), 10),
    stallIntervalMs: parseInt(optional('JOB_STALL_INTERVAL_MS', '5000'), 10),
  },
  retry: {
    baseDelayMs: parseInt(optional('RETRY_BASE_DELAY_MS', '1000'), 10),
    maxDelayMs: parseInt(optional('RETRY_MAX_DELAY_MS', '30000'), 10),
  },
};
