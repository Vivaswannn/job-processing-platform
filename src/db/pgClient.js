const { Pool } = require('pg');
const config = require('../config');
const logger = require('../utils/logger');

const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  logger.error({ err }, 'PostgreSQL pool error');
});

/**
 * Execute a parameterized query.
 * @param {string} text  SQL with $1, $2, ... placeholders
 * @param {any[]}  params  Values for placeholders
 * @returns {Promise<import('pg').QueryResult>}
 */
async function query(text, params) {
  return pool.query(text, params);
}

/**
 * Check if the database is reachable.
 * @returns {Promise<boolean>}
 */
async function healthCheck() {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch (err) {
    logger.warn({ err }, 'PostgreSQL health check failed');
    return false;
  }
}

async function close() {
  await pool.end();
}

module.exports = { query, healthCheck, close };
