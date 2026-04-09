const { Router } = require('express');
const { healthCheck: redisHealth } = require('../../queue/redisClient');
const { healthCheck: pgHealth } = require('../../db/pgClient');

const router = Router();

router.get('/', async (_req, res) => {
  const [redis, postgres] = await Promise.all([redisHealth(), pgHealth()]);
  const status = redis && postgres ? 'ok' : 'degraded';
  res.status(status === 'ok' ? 200 : 503).json({
    status,
    redis: redis ? 'ok' : 'error',
    postgres: postgres ? 'ok' : 'error',
  });
});

module.exports = router;
