const { Redis } = require('ioredis');
const config = require('../config');
const logger = require('../utils/logger');

// BullMQ requires connections with maxRetriesPerRequest: null
function createRedisClient() {
  const client = new Redis(config.redisUrl, {
    maxRetriesPerRequest: null, // required by BullMQ
    enableReadyCheck: false,
  });

  client.on('error', (err) => {
    logger.error({ err }, 'Redis connection error');
  });

  return client;
}

let _client;
function getClient() {
  if (!_client) _client = createRedisClient();
  return _client;
}

async function healthCheck() {
  try {
    const pong = await getClient().ping();
    return pong === 'PONG';
  } catch (err) {
    logger.warn({ err }, 'Redis health check failed');
    return false;
  }
}

async function close() {
  if (_client) {
    await _client.quit();
    _client = null;
  }
}

module.exports = { createRedisClient, getClient, healthCheck, close };
