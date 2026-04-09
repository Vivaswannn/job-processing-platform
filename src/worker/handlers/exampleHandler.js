const logger = require('../../utils/logger');

/**
 * Example handler — simulates async work.
 * All handlers receive (payload, jobId) and must return a result object
 * or throw an error to trigger a retry.
 *
 * @param {object} payload
 * @param {string} jobId
 * @returns {Promise<object>}
 */
async function exampleHandler(payload, jobId) {
  logger.info({ jobId, payload }, 'exampleHandler processing');
  // Simulate async work
  await new Promise(resolve => setTimeout(resolve, 100));
  return { processed: true, at: new Date().toISOString() };
}

module.exports = exampleHandler;
