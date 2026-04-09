require('dotenv').config();
const config = require('./config');
const { createServer } = require('./api/server');
const { migrate } = require('./db/migrate');
const { startWorkerPool } = require('./worker/workerPool');
const logger = require('./utils/logger');

async function main() {
  logger.info('Running database migrations...');
  await migrate();

  // Start workers in the same process for simplicity
  // In production, run workers as a separate process via `npm run worker`
  await startWorkerPool();

  const app = createServer();
  app.listen(config.port, () => {
    logger.info({ port: config.port }, 'API server listening');
  });
}

main().catch(err => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
