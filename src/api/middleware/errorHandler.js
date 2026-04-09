const logger = require('../../utils/logger');

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  const statusCode = err.statusCode ?? 500;
  if (statusCode >= 500) {
    logger.error({ err, path: req.path }, 'Unhandled error');
  }
  res.status(statusCode).json({ error: err.message });
}

module.exports = errorHandler;
