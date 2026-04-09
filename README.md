# Job Processing Platform

Production-grade asynchronous job processing system built with Node.js, Redis (BullMQ), PostgreSQL, and Express.

## Quick Start

### Prerequisites
- Docker & Docker Compose
- Node.js 20+

### Run with Docker

```bash
cp .env.example .env
docker compose up --build
```

- API: http://localhost:3000
- Dashboard: http://localhost:3000/dashboard

### Run locally (development)

```bash
cp .env.example .env
# Start infrastructure
docker compose up postgres redis -d

npm install
npm start
```

In a separate terminal, run more workers:
```bash
WORKER_CONCURRENCY=5 npm run worker
```

## Configuration

All configuration is via environment variables (see `.env.example`):

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | API server port |
| `DATABASE_URL` | — | PostgreSQL connection string |
| `REDIS_URL` | — | Redis connection string |
| `WORKER_CONCURRENCY` | `3` | Number of parallel workers |
| `JOB_LOCK_DURATION_MS` | `30000` | Redis lock TTL per job (ms) |
| `JOB_STALL_INTERVAL_MS` | `5000` | How often to check for stalled jobs (ms) |
| `RETRY_BASE_DELAY_MS` | `1000` | Exponential backoff base delay (ms) |
| `RETRY_MAX_DELAY_MS` | `30000` | Maximum retry delay cap (ms) |
| `LOG_LEVEL` | `info` | Pino log level |

## API Reference

### Enqueue a job
```
POST /api/jobs
Content-Type: application/json

{
  "type": "example",
  "idempotency_key": "unique-key-123",
  "payload": { "data": "here" },
  "priority": 10,
  "max_retries": 3,
  "scheduled_at": "2026-04-09T08:00:00Z"
}
```

### Check job status
```
GET /api/jobs/:id
```

### List jobs
```
GET /api/jobs?status=pending&limit=50&offset=0
```

### Cancel a job
```
DELETE /api/jobs/:id
```

### View metrics
```
GET /api/metrics
```

### View workers
```
GET /api/workers
```

### Health check
```
GET /health
```

## Adding a New Job Type

1. Create `src/worker/handlers/myJobHandler.js`:

```js
async function myJobHandler(payload, jobId) {
  // your logic here
  return { done: true };
}
module.exports = myJobHandler;
```

2. Register in `src/worker/worker.js`:

```js
const HANDLERS = {
  'example': require('./handlers/exampleHandler'),
  'my-job':  require('./handlers/myJobHandler'),
};
```

3. Enqueue jobs with `"type": "my-job"`.

## Running Tests

```bash
# All tests (requires Postgres + Redis running)
npm test

# Unit tests only
npm run test:unit

# Integration tests only
npm run test:integration
```

## Architecture

```
Client → Express API → Job Service → BullMQ (Redis) → Workers → PostgreSQL
                                                          ↕
                                                    State updates
                                                    every transition
```

Jobs flow: `pending → processing → completed | failed (→ retry → pending)`
