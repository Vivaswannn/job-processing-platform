const express = require('express');
const path = require('path');
const errorHandler = require('./middleware/errorHandler');
const healthRouter   = require('./routes/health');
const jobsRouter     = require('./routes/jobs');
const metricsRouter  = require('./routes/metrics');
const workersRouter  = require('./routes/workers');

function createServer() {
  const app = express();

  app.use(express.json());

  // Serve dashboard static files
  app.use('/dashboard', express.static(path.join(__dirname, '../../dashboard')));

  // Routes
  app.use('/health',       healthRouter);
  app.use('/api/jobs',     jobsRouter);
  app.use('/api/metrics',  metricsRouter);
  app.use('/api/workers',  workersRouter);

  app.use(errorHandler);

  return app;
}

module.exports = { createServer };
