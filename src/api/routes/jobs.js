const { Router } = require('express');
const Joi = require('joi');
const { validate } = require('../middleware/validate');
const jobService = require('../../services/jobService');

const router = Router();

const enqueueSchema = Joi.object({
  type:            Joi.string().max(255).required(),
  idempotency_key: Joi.string().max(255).required(),
  payload:         Joi.object().default({}),
  priority:        Joi.number().integer().min(0).max(100).default(0),
  max_retries:     Joi.number().integer().min(0).max(10).default(3),
  scheduled_at:    Joi.date().iso().optional(),
});

router.post('/', validate(enqueueSchema), async (req, res, next) => {
  try {
    const job = await jobService.enqueue(req.body);
    // Detect idempotent hit: job was already created before this request
    const isNew = (Date.now() - new Date(job.created_at).getTime()) < 500;
    res.status(isNew ? 201 : 200).json(job);
  } catch (err) {
    next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const limit  = Math.min(parseInt(req.query.limit  ?? '50', 10), 200);
    const offset = parseInt(req.query.offset ?? '0', 10);
    const result = await jobService.list({
      status: req.query.status,
      type:   req.query.type,
      limit,
      offset,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const job = await jobService.getById(req.params.id);
    res.json(job);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const job = await jobService.cancel(req.params.id);
    res.json(job);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
