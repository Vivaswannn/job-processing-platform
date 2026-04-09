const { Router } = require('express');
const metricsService = require('../../services/metricsService');

const router = Router();

router.get('/', async (_req, res, next) => {
  try {
    const metrics = await metricsService.getMetrics();
    res.json(metrics);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
