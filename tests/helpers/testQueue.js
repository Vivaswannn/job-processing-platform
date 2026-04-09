const { getQueue, close } = require('../../src/queue/jobQueue');

async function flushQueue() {
  const queue = getQueue();
  await queue.obliterate({ force: true });
}

async function closeQueue() {
  await close();
}

module.exports = { flushQueue, closeQueue };
