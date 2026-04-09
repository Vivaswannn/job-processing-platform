const jobRepo = require('../db/repositories/jobRepository');
const workerRepo = require('../db/repositories/workerRepository');

async function getMetrics() {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

  const [jobCounts, workerCounts, completedLastHour, failedLastHour] = await Promise.all([
    jobRepo.countByStatus(),
    workerRepo.countByStatus(),
    jobRepo.countCompletedSince(oneHourAgo),
    jobRepo.countFailedSince(oneHourAgo),
  ]);

  return {
    queue: jobCounts,
    workers: {
      total: Object.values(workerCounts).reduce((a, b) => a + b, 0),
      ...workerCounts,
    },
    throughput: {
      completed_last_hour: completedLastHour,
      failed_last_hour: failedLastHour,
    },
  };
}

async function getWorkers() {
  return workerRepo.listAll();
}

module.exports = { getMetrics, getWorkers };
