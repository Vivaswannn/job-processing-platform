const fs = require('fs');
const path = require('path');
const { query } = require('./pgClient');
const logger = require('../utils/logger');

async function migrate() {
  await query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename VARCHAR(255) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const migrationsDir = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort();

  for (const file of files) {
    const { rows } = await query(
      'SELECT 1 FROM schema_migrations WHERE filename = $1',
      [file]
    );
    if (rows.length > 0) continue;

    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    try {
      await query(sql);
      await query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
      logger.info({ migration: file }, 'Migration applied');
    } catch (err) {
      logger.error({ err, migration: file }, 'Migration failed');
      throw new Error(`Migration ${file} failed: ${err.message}`);
    }
  }
}

module.exports = { migrate };
