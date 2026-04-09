const db = require('../pgClient');

async function upsert(id, status) {
  const { rows } = await db.query(
    `INSERT INTO workers (id, status)
     VALUES ($1, $2)
     ON CONFLICT (id) DO UPDATE
       SET status = EXCLUDED.status, last_heartbeat = NOW()
     RETURNING *`,
    [id, status]
  );
  return rows[0];
}

async function heartbeat(id) {
  const { rows } = await db.query(
    'UPDATE workers SET last_heartbeat = NOW() WHERE id = $1 RETURNING *',
    [id]
  );
  return rows[0] ?? null;
}

async function setCurrentJob(id, jobId) {
  const { rows } = await db.query(
    'UPDATE workers SET current_job_id = $2, status = $3 WHERE id = $1 RETURNING *',
    [id, jobId, jobId ? 'busy' : 'idle']
  );
  return rows[0] ?? null;
}

async function findById(id) {
  const { rows } = await db.query('SELECT * FROM workers WHERE id = $1', [id]);
  return rows[0] ?? null;
}

async function listAll() {
  const { rows } = await db.query('SELECT * FROM workers ORDER BY started_at ASC');
  return rows;
}

/**
 * Mark workers as dead if their last heartbeat is older than `thresholdSeconds`.
 */
async function markDead(thresholdSeconds) {
  await db.query(
    `UPDATE workers SET status = 'dead'
     WHERE status != 'dead'
       AND last_heartbeat < NOW() - ($1 || ' seconds')::INTERVAL`,
    [thresholdSeconds]
  );
}

async function countByStatus() {
  const { rows } = await db.query(`
    SELECT status, COUNT(*)::int AS count FROM workers GROUP BY status
  `);
  const base = { idle: 0, busy: 0, dead: 0 };
  for (const row of rows) {
    if (row.status in base) base[row.status] = row.count;
  }
  return base;
}

module.exports = { upsert, heartbeat, setCurrentJob, findById, listAll, markDead, countByStatus };
