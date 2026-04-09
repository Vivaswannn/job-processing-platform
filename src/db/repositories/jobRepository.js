const db = require('../pgClient');

// Status-to-timestamp column mapping
const STATUS_TIMESTAMPS = {
  processing: 'started_at',
  completed:  'completed_at',
  failed:     'failed_at',
  cancelled:  'cancelled_at',
};

async function create({ idempotency_key, type, payload, priority, max_retries, scheduled_at }) {
  const { rows } = await db.query(
    `INSERT INTO jobs
       (idempotency_key, type, payload, priority, max_retries, scheduled_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [idempotency_key, type, JSON.stringify(payload ?? {}), priority ?? 0, max_retries ?? 3, scheduled_at ?? null]
  );
  return rows[0];
}

async function findById(id) {
  const { rows } = await db.query('SELECT * FROM jobs WHERE id = $1', [id]);
  return rows[0] ?? null;
}

async function findByIdempotencyKey(key) {
  const { rows } = await db.query('SELECT * FROM jobs WHERE idempotency_key = $1', [key]);
  return rows[0] ?? null;
}

/**
 * @param {string} id
 * @param {string} status
 * @param {object} extra  Optional fields: worker_id, last_error, result, attempts
 */
async function updateStatus(id, status, extra = {}) {
  const tsCol = STATUS_TIMESTAMPS[status];
  const now = new Date();

  // Build dynamic SET clause
  const fields = ['status = $2', 'updated_at = $3'];
  const values = [id, status, now];

  if (tsCol) {
    values.push(now);
    fields.push(`${tsCol} = $${values.length}`);
  }

  const allowed = ['worker_id', 'last_error', 'result', 'attempts'];
  for (const key of allowed) {
    if (key in extra) {
      const val = key === 'result' ? JSON.stringify(extra[key]) : extra[key];
      values.push(val);
      fields.push(`${key} = $${values.length}`);
    }
  }

  const { rows } = await db.query(
    `UPDATE jobs SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
    values
  );
  return rows[0] ?? null;
}

async function list({ status, type, limit = 50, offset = 0 }) {
  const conditions = [];
  const values = [];

  if (status) {
    values.push(status);
    conditions.push(`status = $${values.length}`);
  }
  if (type) {
    values.push(type);
    conditions.push(`type = $${values.length}`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  values.push(limit);
  const limitIdx = values.length;
  values.push(offset);
  const offsetIdx = values.length;

  const countValues = values.slice(0, -2);

  const [jobsResult, countResult] = await Promise.all([
    db.query(
      `SELECT * FROM jobs ${where} ORDER BY priority DESC, created_at ASC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      values
    ),
    db.query(`SELECT COUNT(*) AS total FROM jobs ${where}`, countValues),
  ]);

  return {
    jobs: jobsResult.rows,
    total: parseInt(countResult.rows[0].total, 10),
  };
}

async function countByStatus() {
  const { rows } = await db.query(`
    SELECT status, COUNT(*)::int AS count
    FROM jobs
    GROUP BY status
  `);

  const base = { pending: 0, processing: 0, completed: 0, failed: 0, cancelled: 0 };
  for (const row of rows) {
    if (row.status in base) base[row.status] = row.count;
  }
  return base;
}

async function countCompletedSince(since) {
  const { rows } = await db.query(
    'SELECT COUNT(*)::int AS count FROM jobs WHERE status = $1 AND completed_at >= $2',
    ['completed', since]
  );
  return rows[0].count;
}

async function countFailedSince(since) {
  const { rows } = await db.query(
    'SELECT COUNT(*)::int AS count FROM jobs WHERE status = $1 AND failed_at >= $2',
    ['failed', since]
  );
  return rows[0].count;
}

module.exports = {
  create,
  findById,
  findByIdempotencyKey,
  updateStatus,
  list,
  countByStatus,
  countCompletedSince,
  countFailedSince,
};
