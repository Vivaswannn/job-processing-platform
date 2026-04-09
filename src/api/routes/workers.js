const { Router } = require('express');
const metricsService = require('../../services/metricsService');

const router = Router();

router.get('/', async (_req, res, next) => {
  try {
    const workers = await metricsService.getWorkers();
    res.json({ workers });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
