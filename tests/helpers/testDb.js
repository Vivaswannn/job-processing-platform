const { query, close } = require('../../src/db/pgClient');
const { migrate } = require('../../src/db/migrate');

async function setupTestDb() {
  await migrate();
}

async function cleanDb() {
  await query('DELETE FROM workers');
  await query('DELETE FROM jobs');
}

async function closeDb() {
  await close();
}

module.exports = { setupTestDb, cleanDb, closeDb };
