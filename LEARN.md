# LEARN.md — Complete Study Guide for Job Processing Platform

This file is your personal guide to understanding everything built in this project.
Read it top to bottom. By the end, you will understand every file, every decision, and every concept well enough to explain it in an interview.

---

# Section 1: What This Project Does

## The Problem in Simple Terms

Imagine you are building an app. A user clicks a button — say "Send Invoice" or "Export Report" or "Send Welcome Email". These tasks take time. If your server tries to do them immediately, while the user is still waiting, two bad things happen:

1. **The user has to wait** — sometimes 5-30 seconds for something like sending an email or generating a PDF.
2. **If the server crashes** mid-way, the task is lost forever. The invoice never gets sent. No one knows.

The solution is: **don't do the work right now. Write it down and do it later.**

This project is a system that lets you:
- **Accept a task** from a user (via an API call)
- **Save it reliably** so it doesn't get lost
- **Process it in the background** using workers
- **Retry it automatically** if something goes wrong
- **Track its status** the whole time

---

## Real-World Analogy: Swiggy's Order System

Think about placing a food order on Swiggy:

1. You place an order → Swiggy says "Order Received!" immediately (they don't wait for the restaurant to confirm first)
2. Behind the scenes, your order goes into a queue
3. A delivery agent (worker) picks it up and starts working
4. If the restaurant is busy and doesn't respond, Swiggy retries
5. You can track the status: Pending → Processing → Delivered

**This project works exactly the same way**, just for software tasks instead of food.

| Swiggy                     | This Project                     |
|----------------------------|----------------------------------|
| Place an order             | POST /api/jobs                   |
| Order queue at restaurant  | BullMQ queue in Redis            |
| Delivery agent             | Worker process                   |
| Restaurant prepares food   | Handler function executes        |
| Order history in app       | Jobs table in PostgreSQL         |
| "Order Received" instant reply | 201 response with job ID    |
| Retry if restaurant is busy | Exponential backoff retries    |

Another analogy: **A hospital token system**. When you arrive at a hospital, they give you a token (job ID). You go sit down (the job is queued). Nurses (workers) call tokens one by one. If a doctor is busy, your token waits. You can check the screen for your status at any time.

---

## The Overall Flow, Start to Finish

Here is exactly what happens when someone uses this system:

```
Step 1: Client sends HTTP POST /api/jobs with task details
         ↓
Step 2: Express validates the request (is it well-formed?)
         ↓
Step 3: JobService checks: has this job been submitted before? (idempotency)
         ↓
Step 4: Job is saved to PostgreSQL with status = "pending"
         ↓
Step 5: Job is added to the Redis/BullMQ queue
         ↓
Step 6: Client gets a response immediately with the job ID
         ↓
         (Meanwhile, in the background...)
         ↓
Step 7: A Worker sees the job in Redis and picks it up
         ↓
Step 8: PostgreSQL is updated: status = "processing"
         ↓
Step 9: The Handler function runs (the actual work)
         ↓
Step 10a: If success → PostgreSQL updated: status = "completed", result saved
Step 10b: If failure → BullMQ retries (with delay). After all retries fail → status = "failed"
         ↓
Step 11: Dashboard shows live status. Client can poll GET /api/jobs/:id
```

---

# Section 2: Key Concepts Explained

## What is a Job Queue and Why Do We Need One?

A **job queue** is like a to-do list that multiple workers can pull from.

Without a queue, when a request comes in, your server does the work immediately and blocks. This causes:
- Slow responses (user waits)
- Lost work if the server crashes
- Cannot scale (one task blocks other requests)

With a queue:
- Work is written down first (fast)
- Workers process it independently (in background)
- If a worker crashes, the job stays in the queue and gets picked up again
- You can add more workers to handle more load

In this project, the queue is managed by **BullMQ**, which stores jobs in **Redis**. BullMQ handles priority ordering, delays, retries, and locking — all the hard parts of a queue.

---

## What is Redis and Why Do We Use It Here?

**Redis** is a database that stores everything in memory (RAM). Because RAM is much faster than disk, Redis can read and write millions of operations per second.

Why use Redis for the queue (and not PostgreSQL)?

1. **Speed**: Workers need to check "is there a new job?" thousands of times per second. Redis handles this without breaking a sweat. Doing this on PostgreSQL would create enormous database load.
2. **Pub/Sub**: Redis can notify workers the instant a new job arrives, instead of workers constantly polling. BullMQ uses this.
3. **Atomic operations**: Redis has special commands like `BRPOPLPUSH` that let a worker atomically move a job from "waiting" to "active" in one step — no two workers can grab the same job.

**Important limitation**: Redis stores data in RAM. If Redis crashes and restarts, data could be lost (unless persistence is configured). This is why we also write to PostgreSQL — it's the reliable, permanent record.

---

## What is PostgreSQL and Why Do We Use It Here?

**PostgreSQL** (or just "Postgres") is a traditional relational database that stores data on disk. It's reliable, ACID-compliant (meaning: data won't get corrupted or lost even if power goes out), and supports complex queries.

In this project, PostgreSQL serves as the **source of truth**. Every job that exists, every status change, every result — all permanently stored in Postgres.

Redis is the **fast dispatch layer** (get work done quickly). Postgres is the **permanent record** (never lose anything).

This dual-system approach is called the **dual-write pattern**:
- When a job is created: write to Postgres first, then add to Redis
- When a job finishes: update Postgres with the result

If Redis loses all data tomorrow, you can rebuild the queue from Postgres. If a job disappears from Redis, Postgres still knows it existed.

---

## What is Idempotency and Why It Matters?

**Idempotency** means: doing the same operation multiple times has the same effect as doing it once.

**The problem it solves**: Networks are unreliable. Imagine a client sends "create job" and the network drops before getting the response. The client doesn't know if the job was created or not. So it retries. Now you might have two identical jobs. This could mean:
- Two emails sent to the same user
- Invoice generated twice
- Report exported twice

**How this project solves it**: Every job submission includes an `idempotency_key` — a unique string chosen by the client (like `"send-invoice-order-123"`). Before creating a job, the system checks: "Have we seen this key before?" If yes, return the existing job. If no, create a new one.

```
Client sends: { type: "send-email", idempotency_key: "email-user-456-signup" }

First time:  Key not found → Create job → Return new job (status 201)
Second time: Key found → Return existing job → No duplicate created (status 200)
```

The `UNIQUE` constraint on `idempotency_key` in PostgreSQL is the safety net — even if two requests race each other simultaneously, the database will reject the second insert.

---

## What is At-Least-Once Delivery?

**At-least-once delivery** means: a job will be executed **at least one time**, but possibly more.

The alternative is **exactly-once delivery** — but that is extremely hard to guarantee in distributed systems. It requires complex coordination between systems and usually sacrifices performance.

This project uses at-least-once delivery because:
1. BullMQ "locks" a job when a worker picks it up. If the worker crashes mid-execution, the lock expires and BullMQ makes the job available again for another worker.
2. The job might run twice in this case (once before the crash, once after).

**How to handle this**: Make your handlers **idempotent**. If your handler sends an email, check first if the email was already sent before sending again. If it generates a PDF, check if the PDF already exists. This way, running twice produces the same result as running once.

---

## What is a Worker and How Does It Work?

A **worker** is a process (or part of a process) that sits in a loop doing this:

```
1. Ask Redis: "Is there a job waiting?"
2. If yes: grab it (lock it so no other worker grabs it)
3. Execute the handler function for that job type
4. If success: mark it done in both Redis and PostgreSQL
5. If failure: release it (BullMQ will retry it later)
6. Go back to step 1
```

In this project:
- The `worker.js` file defines what a single worker does
- The `workerPool.js` file creates N workers (controlled by `WORKER_CONCURRENCY` env var, default 3)
- Each worker is a BullMQ `Worker` instance with `concurrency: 1` (handles one job at a time)
- Workers send a **heartbeat** to PostgreSQL every 10 seconds to say "I'm still alive"
- If a worker's heartbeat goes stale for 30+ seconds, it gets marked "dead"

Workers run **in the background** — they don't handle HTTP requests. The API server and workers are two separate concerns that can be run as separate processes.

---

## What is Exponential Backoff?

**Exponential backoff** is a retry strategy where each retry waits longer than the previous one.

Imagine a job fails because an external API is down. If you retry immediately:
- Attempt 1 fails → wait 1 second → retry
- Attempt 2 fails → wait 1 second → retry
- Attempt 3 fails → wait 1 second → retry

This hammers the external API with requests, making it harder to recover.

With exponential backoff:
- Attempt 1 fails → wait 1 second → retry
- Attempt 2 fails → wait 2 seconds → retry
- Attempt 3 fails → wait 4 seconds → retry
- Attempt 4 fails → wait 8 seconds → retry

The wait time doubles each time (`base * 2^attempt`). This gives the failing system time to recover while still eventually retrying.

In this project, BullMQ handles this automatically:
```js
backoff: {
  type: 'exponential',
  delay: config.retry.baseDelayMs,  // starts at 1000ms (1 second)
}
```

---

## What is a Locking Strategy and Why Do We Need It?

When multiple workers are running, they all watch the same queue. Without locking, two workers might grab the same job simultaneously, causing it to run twice.

**BullMQ's locking strategy**:
1. When a worker picks up a job, it atomically sets a lock in Redis with a timeout (e.g., 30 seconds)
2. While the lock exists, no other worker can claim that job
3. The worker must renew the lock periodically while processing
4. If the worker crashes, the lock expires after 30 seconds, and another worker can claim it

In this project:
```js
lockDuration: config.job.lockDurationMs,   // 30000ms = 30 seconds
stalledInterval: config.job.stallIntervalMs // 5000ms = check for stalled jobs every 5s
```

This is why long-running jobs need to renew locks — a job that takes 60 seconds needs to renew the 30-second lock at least twice.

---

# Section 3: File by File Breakdown

## `package.json`

**What it does**: The project's identity card and instruction manual. Tells Node.js what libraries to use and how to run the project.

**Why it exists**: Every Node.js project needs this file. It's how `npm install` knows what to download.

**What breaks if deleted**: Nothing will run. You can't install dependencies. The project becomes unusable.

**Key parts explained**:

```json
"scripts": {
  "start": "node src/index.js"
```
Run this when deploying to production. Starts the full system (API + workers).

```json
  "dev": "node --watch src/index.js"
```
`--watch` is a built-in Node.js feature (added in v18) that auto-restarts the server when you change a file. Like `nodemon` but built in.

```json
  "worker": "node src/worker/workerPool.js"
```
Run this separately if you want workers as an independent process (e.g., in a separate Docker container from the API).

```json
  "test": "jest --runInBand --forceExit"
```
`--runInBand`: Run test files one at a time, not in parallel. Needed because multiple test files hit the same database — parallel runs would cause them to interfere with each other.
`--forceExit`: After tests finish, forcefully kill the process. Without this, open database connections would keep Node.js alive forever, and Jest would never exit.

**Dependencies explained**:
- `bullmq`: The job queue library built on Redis. Handles everything queue-related.
- `express`: Web framework for the HTTP API.
- `ioredis`: Redis client library. BullMQ requires this specific client.
- `pg`: Official PostgreSQL client for Node.js.
- `pino`: Extremely fast structured logging library.
- `pino-pretty`: Makes pino logs human-readable during development.
- `joi`: Schema validation library. Define what valid input looks like.
- `dotenv`: Reads a `.env` file and loads its contents into `process.env`.

---

## `.env.example`

**What it does**: A template showing every environment variable the project needs, with example values.

**Why it exists**: The real `.env` file contains secrets (database passwords) and should never be committed to git. The `.env.example` file shows developers what variables to create without exposing real values.

**What breaks if deleted**: Nothing breaks at runtime. But a new developer setting up the project won't know what environment variables to configure.

**Variables explained**:
- `PORT=3000` — Which port the HTTP server listens on.
- `DATABASE_URL` — Full connection string to PostgreSQL. Includes host, port, username, password, database name.
- `REDIS_URL` — Connection string to Redis.
- `WORKER_CONCURRENCY=3` — How many worker instances to run simultaneously.
- `JOB_LOCK_DURATION_MS=30000` — How long (in milliseconds) a worker holds a lock on a job before it's considered stalled.
- `JOB_STALL_INTERVAL_MS=5000` — How often BullMQ checks for stalled jobs.
- `RETRY_BASE_DELAY_MS=1000` — Starting delay for exponential backoff.
- `RETRY_MAX_DELAY_MS=30000` — Maximum delay between retries.
- `LOG_LEVEL=info` — How verbose logging should be. Options: `trace`, `debug`, `info`, `warn`, `error`.

---

## `src/config/index.js`

**What it does**: Reads all environment variables, validates them, and exports a clean configuration object used by the rest of the application.

**Why it exists**: Without this, every file would read `process.env.DATABASE_URL` directly. If that variable is missing, you'd get an error deep inside a database query — confusing and hard to debug. This file validates everything at startup so the app fails immediately with a clear error message if anything is misconfigured.

**What breaks if deleted**: Every file that needs configuration would have to read `process.env` directly with no validation. Missing or invalid environment variables would cause cryptic errors far from the source of the problem.

**Key functions explained**:

```js
function required(name) {
  const val = (process.env[name] ?? '').trim();
  if (!val) throw new Error(`${name} is required`);
  return val;
}
```
Reads an environment variable. `.trim()` removes whitespace — so `DATABASE_URL=   ` (spaces only) is treated the same as missing. Throws immediately if empty.

```js
function optional(name, defaultValue) {
  return process.env[name] ?? defaultValue;
}
```
Reads an environment variable but returns a default if it's not set. Safe for non-critical config.

```js
function requiredInt(name, defaultValue) {
  const raw = process.env[name] ?? defaultValue;
  const num = parseInt(raw, 10);
  if (isNaN(num)) throw new Error(`${name} must be a valid integer, got: ${raw}`);
  return num;
}
```
Like `required`, but converts the value to an integer. If someone sets `WORKER_CONCURRENCY=three`, this catches it immediately. `parseInt` with radix `10` means "interpret as decimal number" (not hex or octal).

```js
module.exports = {
  port: requiredInt('PORT', '3000'),
  databaseUrl: required('DATABASE_URL'),
  ...
};
```
Exports a single object. The rest of the app does `const config = require('./config')` and accesses `config.port`, `config.databaseUrl`, etc. Values are validated once at module load time.

---

## `src/utils/logger.js`

**What it does**: Creates and exports a single shared logging object used across the entire application.

**Why it exists**: `console.log` is fine for debugging locally but terrible in production. It outputs plain text with no structure, no timestamps, no severity levels, and is slow. Pino outputs structured JSON that log aggregation systems (Datadog, Cloudwatch, Splunk) can index and query. "Find all errors from worker-2 in the last hour" becomes a simple filter.

**What breaks if deleted**: All logging would need to be replaced. The app would still run but you'd have zero visibility into what's happening.

**Key code explained**:

```js
const logger = pino({
  level: config.logLevel,
```
Only log messages at this level or above. `info` means you see `info`, `warn`, `error` but not `debug` or `trace`. This prevents log flooding in production.

```js
  transport:
    config.nodeEnv !== 'production'
      ? { target: 'pino-pretty', options: { colorize: true } }
      : undefined,
```
In development: use `pino-pretty` to format logs with colors and human-readable timestamps.
In production: raw JSON. A typical pino log looks like:
```json
{"level":30,"time":1712345678,"workerId":"worker-1234-1","jobId":"abc-123","msg":"Job started"}
```
Everything is a structured field that can be searched.

**How it's used throughout the codebase**:
```js
logger.info({ workerId, jobId }, 'Job started');
logger.error({ err, path: req.path }, 'Unhandled error');
logger.warn({ workerId, attempt: 3 }, 'Job attempt failed, will retry');
```
First argument is an object of extra fields. Second is the message. This makes logs queryable — you can filter by `workerId` or `jobId`.

---

## `src/db/migrations/001_initial.sql`

**What it does**: Defines the database schema — the structure of all tables, columns, data types, and indexes.

**Why it exists**: The database doesn't know anything about your application's data structure until you tell it. This file creates the `jobs` and `workers` tables with all their columns.

**What breaks if deleted**: The migration runner won't find any SQL to run. If the tables don't exist, every database query will fail. The application cannot start usefully.

**The `jobs` table explained column by column**:

```sql
id UUID PRIMARY KEY DEFAULT gen_random_uuid()
```
Every job gets a unique ID. UUID (like `550e8400-e29b-41d4-a716-446655440000`) is used instead of simple numbers (1, 2, 3...) because:
- UUIDs can be generated anywhere without coordination
- They don't reveal how many jobs exist (no sequential guessing)
- Safe to merge across databases

`gen_random_uuid()` generates the UUID inside PostgreSQL using the `pgcrypto` extension.

```sql
idempotency_key VARCHAR(255) UNIQUE NOT NULL
```
`UNIQUE` means the database enforces that no two rows can have the same value. This is the database-level guarantee behind idempotency. `NOT NULL` means it must always have a value.

```sql
payload JSONB NOT NULL DEFAULT '{}'
```
`JSONB` is PostgreSQL's binary JSON format. It stores arbitrary structured data efficiently and supports queries like `WHERE payload->>'email' = 'user@example.com'`. Default `'{}'` means empty object if no payload provided.

```sql
status VARCHAR(50) NOT NULL DEFAULT 'pending'
```
Possible values: `pending`, `processing`, `completed`, `failed`, `cancelled`. Starts as `pending`.

```sql
started_at TIMESTAMPTZ,
completed_at TIMESTAMPTZ,
failed_at TIMESTAMPTZ,
cancelled_at TIMESTAMPTZ,
```
`TIMESTAMPTZ` = timestamp with timezone. These columns start as `NULL` and get filled in as the job moves through states. Having separate columns lets you calculate: "how long did this job wait?" (`started_at - created_at`) and "how long did it run?" (`completed_at - started_at`).

```sql
last_error TEXT,
result JSONB,
worker_id VARCHAR(255),
```
- `last_error`: If a job fails, the error message is stored here. Useful for debugging.
- `result`: Whatever the handler function returns on success.
- `worker_id`: Which worker processed this job.

```sql
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
```
An index is like a book's index — instead of scanning every page (row), you jump directly to what you need. This makes `WHERE status = 'pending'` fast even with millions of rows.

```sql
CREATE INDEX IF NOT EXISTS idx_jobs_scheduled ON jobs(scheduled_at)
WHERE scheduled_at IS NOT NULL;
```
A **partial index** — only indexes rows where `scheduled_at` has a value. Most jobs don't have a scheduled time, so indexing all rows would waste space. This indexes only the rows that matter for scheduled job queries.

**The `workers` table**:

```sql
current_job_id UUID REFERENCES jobs(id) ON DELETE SET NULL
```
A **foreign key** — `current_job_id` must be a valid `id` from the `jobs` table. `ON DELETE SET NULL` means: if the referenced job is deleted, this field automatically becomes `NULL` (instead of leaving a broken reference).

```sql
last_heartbeat TIMESTAMPTZ NOT NULL DEFAULT NOW()
```
Starts at the current time. Updated every 10 seconds by living workers. If this falls behind, the worker is presumed dead.

---

## `src/db/migrate.js`

**What it does**: Runs SQL migration files in order, tracking which ones have already been applied so they never run twice.

**Why it exists**: The database starts empty. Before the app can use it, the tables need to be created. This file does that automatically on startup. It also ensures that when you add new migrations (e.g., `002_add_retry_column.sql`), only the new ones run — not the ones that already ran.

**What breaks if deleted**: The app starts but tries to query tables that don't exist. Every database operation fails with "relation does not exist".

**Key code explained**:

```js
await query(`
  CREATE TABLE IF NOT EXISTS schema_migrations (
    filename VARCHAR(255) PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`);
```
First, create a table to track which migrations have run. `IF NOT EXISTS` means this is safe to run multiple times — if the table already exists, nothing happens. This table is the "migration log".

```js
const files = fs.readdirSync(migrationsDir)
  .filter(f => f.endsWith('.sql'))
  .sort();
```
Read all `.sql` files from the `migrations/` directory and sort them alphabetically. The `001_`, `002_` naming convention ensures they run in the right order.

```js
const { rows } = await query(
  'SELECT 1 FROM schema_migrations WHERE filename = $1', [file]
);
if (rows.length > 0) continue;  // Already applied, skip
```
For each file, check the tracking table. If it's already been applied, skip it. This is what makes migrations **idempotent** — running migrate() ten times is safe.

```js
await query(sql);
await query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
logger.info({ migration: file }, 'Migration applied');
```
Run the SQL, then record it in the tracking table. If the SQL fails (e.g., syntax error), an exception is thrown and the recording step never runs — so next time, the migration will be attempted again.

---

## `src/db/pgClient.js`

**What it does**: Creates and manages a pool of PostgreSQL database connections. Provides a simple `query()` function that the rest of the app uses to talk to the database.

**Why it exists**: Opening a fresh database connection for every query is expensive (takes 50-100ms and uses significant memory on the Postgres server). A connection pool maintains a set of open connections and reuses them. This file creates that pool and exposes a simple interface so the rest of the code doesn't need to know about connections at all.

**What breaks if deleted**: Nothing can talk to the database. Every repository function fails. The entire application becomes non-functional.

**Key code explained**:

```js
const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 10,
```
`max: 10` — Keep at most 10 simultaneous open connections. This is a tradeoff: too few means queries queue up under load; too many means PostgreSQL runs out of memory (it spawns a process per connection).

```js
  idleTimeoutMillis: 30000,
```
If a connection sits unused for 30 seconds, close it. Prevents connection accumulation during quiet periods.

```js
  connectionTimeoutMillis: 5000,
```
If no connection is available from the pool within 5 seconds (all 10 are busy), fail with an error instead of waiting indefinitely. This prevents request pileup during database overload.

```js
pool.on('error', (err) => {
  logger.error({ err }, 'PostgreSQL pool error');
});
```
If a connection in the pool unexpectedly dies (network blip, Postgres restart), log it. The pool will replace that connection automatically.

```js
async function query(text, params) {
  return pool.query(text, params);
}
```
The entire public API of this module. All SQL goes through here. `text` is the SQL with `$1`, `$2` placeholders. `params` is the array of actual values. This parameterized approach is what prevents SQL injection attacks — values are sent separately and never interpreted as SQL.

```js
async function healthCheck() {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch (err) {
    logger.warn({ err }, 'PostgreSQL health check failed');
    return false;
  }
}
```
`SELECT 1` is the smallest possible query — just returns the number 1. If this fails, the database is unreachable. Returns `true`/`false` (never throws) so the health route can report status gracefully.

---

## `src/db/repositories/jobRepository.js`

**What it does**: Encapsulates every SQL query related to jobs. No other file in the project writes SQL for jobs — they all call functions from this file.

**Why it exists**: This is the **Repository pattern**. It creates a clean boundary between "how data is stored" and "what the business logic does with it". Benefits:
- All job SQL is in one place
- Easy to find and optimize queries
- Services can be tested by mocking this file — no real database needed
- Could swap PostgreSQL for another database by only changing this one file

**What breaks if deleted**: Every service and test that needs job data breaks. `jobService.js` has no way to read or write jobs.

**Key functions explained**:

```js
async function create({ idempotency_key, type, payload, priority, max_retries, scheduled_at }) {
  const { rows } = await db.query(
    `INSERT INTO jobs (...) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [idempotency_key, type, JSON.stringify(payload ?? {}), ...]
  );
  return rows[0];
}
```
`RETURNING *` makes PostgreSQL return the complete inserted row immediately, so we don't need a second `SELECT` query.
`JSON.stringify(payload ?? {})` — if payload is null or undefined, use an empty object. Then convert to a JSON string because the database column is JSONB.

```js
async function updateStatus(id, status, extra = {}) {
  const tsCol = STATUS_TIMESTAMPS[status];  // e.g., 'processing' → 'started_at'
  const fields = ['status = $2', 'updated_at = $3'];
  const values = [id, status, now];

  if (tsCol) {
    values.push(now);
    fields.push(`${tsCol} = $${values.length}`);  // e.g., 'started_at = $4'
  }
```
This builds a dynamic SQL UPDATE. When a job moves to `processing`, we set `started_at`. When it moves to `completed`, we set `completed_at`. One function handles all transitions. The `$${values.length}` trick keeps parameter numbers in sync as fields are added.

The `allowed` whitelist:
```js
const allowed = ['worker_id', 'last_error', 'result', 'attempts'];
for (const key of allowed) {
  if (key in extra) { ... }
}
```
Only specific columns can be updated through `extra`. This prevents callers from accidentally (or maliciously) setting arbitrary columns — like `status` again, or `created_at`.

```js
async function list({ status, type, limit = 50, offset = 0 }) {
  const [jobsResult, countResult] = await Promise.all([
    db.query(`SELECT * FROM jobs ${where} ORDER BY priority DESC, created_at ASC
              LIMIT $N OFFSET $M`, values),
    db.query(`SELECT COUNT(*) AS total FROM jobs ${where}`, countValues),
  ]);
  return { jobs: jobsResult.rows, total: parseInt(countResult.rows[0].total, 10) };
}
```
Two queries run simultaneously: one fetches the current page of jobs, one counts all matching jobs. Running them in parallel with `Promise.all` is twice as fast as running them sequentially. The `total` lets clients know how many pages exist without a separate request.

`ORDER BY priority DESC, created_at ASC` — higher priority jobs come first. Within the same priority, older jobs come first (First-In-First-Out).

---

## `src/db/repositories/workerRepository.js`

**What it does**: Encapsulates every SQL query related to workers — creating them, updating their heartbeat, tracking which job they're running, and detecting dead ones.

**Why it exists**: Same Repository pattern as `jobRepository.js`. All worker-related SQL in one place.

**What breaks if deleted**: Workers cannot register themselves in the database. The heartbeat system breaks. Dead worker detection stops working. The workers dashboard shows nothing.

**Key functions explained**:

```js
async function upsert(id, status) {
  const { rows } = await db.query(
    `INSERT INTO workers (id, status) VALUES ($1, $2)
     ON CONFLICT (id) DO UPDATE
       SET status = EXCLUDED.status, last_heartbeat = NOW()
     RETURNING *`,
    [id, status]
  );
```
`ON CONFLICT (id) DO UPDATE` is PostgreSQL's "insert or update in one atomic step." If a worker with this ID already exists (e.g., process restarted), update it. `EXCLUDED.status` refers to the value you were trying to insert. This is safer than "check if exists, then insert or update" because two requests could race and both think the row doesn't exist.

```js
async function heartbeat(id) {
  const { rows } = await db.query(
    'UPDATE workers SET last_heartbeat = NOW() WHERE id = $1 RETURNING *',
    [id]
  );
```
The simplest possible query — just stamp the current timestamp. Called every 10 seconds from the worker pool's `setInterval`. Workers that haven't updated recently are presumed crashed.

```js
async function setCurrentJob(id, jobId) {
  const { rows } = await db.query(
    'UPDATE workers SET current_job_id = $2, status = $3 WHERE id = $1 RETURNING *',
    [id, jobId, jobId ? 'busy' : 'idle']
  );
```
Pass `jobId` when starting work, `null` when done. The ternary `jobId ? 'busy' : 'idle'` automatically sets worker status based on whether they have a job. One query does two things.

```js
async function markDead(thresholdSeconds) {
  await db.query(
    `UPDATE workers SET status = 'dead'
     WHERE status != 'dead'
       AND last_heartbeat < NOW() - ($1 || ' seconds')::INTERVAL`,
    [thresholdSeconds]
  );
```
`($1 || ' seconds')::INTERVAL` — concatenates `30` with `' seconds'` to make `'30 seconds'`, then casts it to a PostgreSQL interval type. Any worker whose `last_heartbeat` is older than 30 seconds (and isn't already dead) gets marked dead. This runs every 20 seconds from the worker pool.

---

## `src/queue/redisClient.js`

**What it does**: Creates Redis connections configured specifically for BullMQ's requirements. Provides a factory function for creating new connections and a shared connection for health checks.

**Why it exists**: BullMQ requires specific Redis connection settings. It also requires multiple separate connections (one per queue, one or more per worker). Centralizing connection creation ensures all connections have the right configuration.

**What breaks if deleted**: No Redis connections. BullMQ cannot create a queue or workers. The entire queuing system fails.

**Key code explained**:

```js
function createRedisClient() {
  return new Redis(config.redisUrl, {
    maxRetriesPerRequest: null,
```
`maxRetriesPerRequest: null` — BullMQ requires this. By default, ioredis limits how many times it retries a failed command. `null` means unlimited retries. BullMQ manages its own retry logic and needs the connection layer to keep trying. BullMQ will throw an explicit error at startup if this isn't set.

```js
    enableReadyCheck: false,
```
Redis normally waits until fully loaded before accepting commands. Disabling this lets BullMQ connect faster. BullMQ handles its own connection state checking.

```js
  client.on('error', (err) => {
    logger.error({ err }, 'Redis connection error');
  });
```
Redis connection errors are logged but don't crash the process. The connection will automatically try to reconnect.

**Why a factory function (`createRedisClient`) instead of one shared connection**:
BullMQ is specific about this — a Queue needs its own connection, and each Worker needs two separate connections (one for commands, one for event subscriptions). If all shared one connection, BullMQ commands would block each other. The factory creates fresh connections on demand.

```js
let _client;
function getClient() {
  if (!_client) _client = createRedisClient();
  return _client;
}
```
The health check endpoint needs just one shared connection. This singleton pattern (`_client` stores it) creates once and reuses.

---

## `src/queue/jobQueue.js`

**What it does**: Wraps BullMQ's Queue class to provide a clean interface for the rest of the application. Handles adding jobs, removing them, and querying counts.

**Why it exists**: BullMQ's API has some quirks specific to its design (priority negation, attempt counting). Wrapping it in this module means:
1. Only this file deals with BullMQ's specific API
2. The rest of the app uses simple functions like `queue.enqueue(...)` without knowing BullMQ internals
3. In tests, this entire module can be mocked in one line

**What breaks if deleted**: Jobs can never be dispatched to workers. The enqueue step in `jobService` fails. Workers have nothing to pick up.

**Key code explained**:

```js
let _queue;
function getQueue() {
  if (!_queue) {
    _queue = new Queue('jobs', { connection: createRedisClient(), ... });
  }
  return _queue;
}
```
**Lazy initialization** — the Queue connects to Redis only when first needed, not when the module is loaded. This is important for tests: if the Queue connected at load time, every test file that imports anything from the project would try to connect to Redis immediately.

```js
defaultJobOptions: {
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 500 },
}
```
BullMQ keeps completed and failed job records in Redis for inspection. Without cleanup, Redis memory grows forever. Keeping the last 1000 completed and 500 failed is a practical limit. These are Redis records — the permanent records are still in PostgreSQL.

```js
async function enqueue(jobId, type, payload, { priority = 0, maxRetries = 3, scheduledAt = null } = {}) {
  const delay = scheduledAt ? Math.max(0, scheduledAt.getTime() - Date.now()) : 0;

  await getQueue().add(type, { jobId, type, payload }, {
    jobId,           // ← Same UUID as PostgreSQL
    priority: -priority,
```
**Priority negation**: BullMQ treats lower numbers as higher priority (like a sorted set). Our API says "priority 100 is most urgent". So we negate: priority 100 becomes `-100` in BullMQ, which is the lowest number, meaning highest priority. Consistent semantics through negation.

```js
    attempts: maxRetries + 1,
```
BullMQ's `attempts` includes the first try. If `max_retries = 3`, you want: 1 original attempt + 3 retries = 4 total attempts. So `maxRetries + 1`.

```js
    backoff: { type: 'exponential', delay: config.retry.baseDelayMs },
```
Tells BullMQ to use exponential backoff between retries, starting at 1000ms. BullMQ doubles this automatically each retry.

```js
async function remove(jobId) {
  const job = await getQueue().getJob(jobId);
  if (!job) return false;  // Already gone — that's okay
  await job.remove();
  return true;
}
```
When a job is cancelled, try to remove it from Redis. If it's already been picked up by a worker and is no longer in the queue, `getJob` returns null. Returning `false` is fine — the important thing is that PostgreSQL gets updated to `cancelled`, which prevents any stale result from being written back.

---

## `src/services/jobService.js`

**What it does**: The business logic brain for job operations. Sits between HTTP routes (which handle requests) and repositories (which handle data). Implements the rules: what idempotency means, what states allow cancellation, etc.

**Why it exists**: Without a service layer, routes would contain business logic, making it impossible to reuse that logic elsewhere (e.g., from a CLI, a cron job, or a test). Services are also independently testable — you can mock the repository and queue and just test the logic.

**What breaks if deleted**: Routes have no logic to call. They'd need to directly call repositories and the queue, mixing concerns and making testing harder.

**Key functions explained**:

```js
function createError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}
```
Creates an Error with an HTTP status code attached. When this error reaches the global error handler in `errorHandler.js`, it reads `err.statusCode` to know what HTTP response to send. This lets you throw domain errors deep in the stack and have them surface correctly at the HTTP layer without each function knowing about HTTP.

```js
async function enqueue({ idempotency_key, type, payload, priority, max_retries, scheduled_at }) {
  const existing = await jobRepo.findByIdempotencyKey(idempotency_key);
  if (existing) return existing;
```
Before creating anything, check if a job with this key already exists. If yes, return it immediately — this is the idempotency fast path. No database insert, no queue operation. Just return what was created before.

```js
  const job = await jobRepo.create({ ... });
  await queue.enqueue(job.id, type, payload, { ... });
  return job;
```
Write to PostgreSQL first, then add to Redis. Order matters: if we added to Redis first and then PostgreSQL failed, workers would pick up a job that has no Postgres record — the worker would fail trying to update a non-existent row. Writing to Postgres first means the record always exists before any worker sees the job.

```js
async function cancel(id) {
  const job = await getById(id);
  if (job.status !== 'pending') {
    throw createError(`Cannot cancel job in status: ${job.status}`, 409);
  }
```
Business rule: only `pending` jobs can be cancelled. A `processing` job is already running — you can't un-execute code. A `completed` job is done. A `failed` job has already failed. The 409 Conflict HTTP status communicates "your request conflicts with the current state of the resource."

```js
  await queue.remove(id).catch(() => {});
  return jobRepo.updateStatus(id, 'cancelled');
```
Try to remove from Redis (best-effort — the job might already be picked up). Always update PostgreSQL to `cancelled` regardless. `.catch(() => {})` swallows errors from `queue.remove` because the Redis removal failing should not prevent the Postgres update.

---

## `src/services/metricsService.js`

**What it does**: Aggregates statistics from both the job and worker repositories into a single metrics object used by the dashboard and metrics API.

**Why it exists**: The metrics route could call both repositories directly, but putting the aggregation logic in a service makes it testable in isolation (just mock the repos) and reusable from anywhere.

**What breaks if deleted**: The metrics API and the dashboard have nothing to show. The `/api/metrics` endpoint would have no data to return.

**Key code explained**:

```js
async function getMetrics() {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

  const [jobCounts, workerCounts, completedLastHour, failedLastHour] = await Promise.all([
    jobRepo.countByStatus(),
    workerRepo.countByStatus(),
    jobRepo.countCompletedSince(oneHourAgo),
    jobRepo.countFailedSince(oneHourAgo),
  ]);
```
Four database queries run in **parallel** using `Promise.all`. All four are independent reads, so running them simultaneously is twice as fast as running them one after another. `Promise.all` waits for all four to finish before continuing.

`oneHourAgo` is calculated once at the start — not inside each query — so all four queries use the exact same point-in-time reference.

```js
  return {
    queue: jobCounts,
    workers: {
      total: Object.values(workerCounts).reduce((a, b) => a + b, 0),
      ...workerCounts,
    },
```
`Object.values(workerCounts)` gives `[idle_count, busy_count, dead_count]`. `.reduce((a, b) => a + b, 0)` sums them to get the total. `...workerCounts` spreads the individual counts into the object too.

---

## `src/api/server.js`

**What it does**: Creates and configures the Express application — registers middleware, mounts routes, and serves the dashboard.

**Why it exists**: Separating server creation from `listen()` (the step that actually binds to a port) is a testing best practice. In tests, you call `createServer()` to get the app, then pass it to `supertest`. In production, `index.js` calls `createServer()` then `app.listen()`. This way, tests don't need to bind to a real port.

**What breaks if deleted**: No HTTP server. The API doesn't exist. Nothing is reachable.

**Key code explained**:

```js
app.use(express.json());
```
Parses incoming requests with `Content-Type: application/json` and puts the parsed body in `req.body`. Without this, `req.body` is `undefined` for all JSON requests.

```js
app.use('/dashboard', express.static(path.join(__dirname, '../../dashboard')));
```
Serves everything in the `dashboard/` folder as static files at the `/dashboard` URL. `index.html` becomes accessible at `/dashboard/index.html` (or just `/dashboard/`). No separate web server needed.

```js
app.use('/health',      healthRouter);
app.use('/api/jobs',    jobsRouter);
app.use('/api/metrics', metricsRouter);
app.use('/api/workers', workersRouter);
app.use(errorHandler);
```
Routes are mounted in order. The `errorHandler` is last — it's the final catch-all for any errors thrown by any of the routes above it.

---

## `src/api/middleware/validate.js`

**What it does**: A **middleware factory** — a function that returns an Express middleware function configured to validate request bodies against a specific schema.

**Why it exists**: Without input validation, any garbage data could reach your service and database. Instead of validating inside each route (duplicated code), this middleware intercepts the request before it reaches the route handler.

**What breaks if deleted**: Invalid requests reach the service layer. Malformed data could cause SQL errors, null reference errors, or data corruption.

**Key code explained**:

```js
function validate(schema) {
  return (req, res, next) => {
```
`validate(schema)` returns a new middleware function. The route registers it like: `router.post('/', validate(enqueueSchema), routeHandler)`. Express calls the middleware before the route handler.

```js
    const { error, value } = schema.validate(req.body, {
      abortEarly: false,
      stripUnknown: true
    });
```
`abortEarly: false` — collect all validation errors before returning. Without this, the client fixes one error, resubmits, gets another error, fixes it, resubmits... Instead, all errors are returned at once.

`stripUnknown: true` — remove any fields not defined in the schema. Security measure: if a client sends `{ "type": "email", "admin": true, "__proto__": {} }`, the extra fields are stripped before the data touches any logic.

```js
    req.body = value;
    next();
```
After validation, `value` is the cleaned, coerced data with defaults applied. Replacing `req.body` means the route handler always receives valid, normalized data. For example, if `priority` wasn't sent but has `.default(0)` in the schema, `req.body.priority` is `0` after this line.

---

## `src/api/middleware/errorHandler.js`

**What it does**: Catches any error thrown or passed to `next(err)` anywhere in the application and sends a clean JSON error response.

**Why it exists**: Without a centralized error handler, each route would need its own try/catch and error formatting logic. Also, unexpected errors (null references, etc.) would crash the request handler and Express would send an HTML error page — which JSON API clients cannot parse.

**What breaks if deleted**: Errors cause incomplete responses (Express's default HTML error page). Unhandled errors might crash the process.

**Key code explained**:

```js
function errorHandler(err, req, res, _next) {
```
Express identifies error-handling middleware by its **4-parameter signature**. If any middleware calls `next(err)` (with an argument), Express skips all regular middleware and calls the first 4-parameter middleware it finds. The `_` prefix on `_next` means "required by the signature but intentionally unused."

```js
  const statusCode = err.statusCode ?? 500;
```
`??` is the nullish coalescing operator — use the right side if the left is `null` or `undefined`. If an error has a `.statusCode` (set by `createError` in the service), use it. Otherwise default to 500 (Internal Server Error).

```js
  if (statusCode >= 500) {
    logger.error({ err, path: req.path }, 'Unhandled error');
  }
```
4xx errors (client mistakes) are not logged — they'd flood your logs. Only 5xx errors (server bugs) are logged because those need attention.

```js
  res.status(statusCode).json({ error: err.message });
```
Always sends JSON. API clients can reliably parse this format for any error condition.

---

## `src/api/routes/jobs.js`

**What it does**: Defines the HTTP endpoints for job management: create, list, get by ID, and cancel.

**Why it exists**: Separating route files by resource (jobs, workers, metrics, health) keeps each file focused and manageable. All job-related HTTP logic is here.

**What breaks if deleted**: No way to create jobs, list them, or cancel them. The core functionality of the platform is inaccessible.

**The Joi schema explained**:

```js
const enqueueSchema = Joi.object({
  type:            Joi.string().max(255).required(),
  idempotency_key: Joi.string().max(255).required(),
  payload:         Joi.object().default({}),
  priority:        Joi.number().integer().min(0).max(100).default(0),
  max_retries:     Joi.number().integer().min(0).max(10).default(3),
  scheduled_at:    Joi.date().iso().optional(),
});
```
- `.max(255)` on strings: matches the database column size. Prevents database truncation errors.
- `.default({})` on payload: if not provided, use empty object. No need to check for null in the service.
- `min(0).max(100)` on priority: prevents absurd values.
- `min(0).max(10)` on max_retries: prevents infinite retry loops.
- `Joi.date().iso()`: parses ISO 8601 date strings (`"2024-06-15T10:00:00Z"`) into Date objects.

**The idempotency response code heuristic**:

```js
const isNew = (Date.now() - new Date(job.created_at).getTime()) < 500;
res.status(isNew ? 201 : 200).json(job);
```
When a duplicate `idempotency_key` arrives, the service returns the existing job. But the route needs to distinguish "I just created this" (HTTP 201 Created) from "this already existed" (HTTP 200 OK). The check: if the job was created less than 500ms ago, it's new. This works because an idempotent duplicate will have a `created_at` from minutes or hours ago, while a genuinely new job was just created milliseconds ago.

**Pagination on GET /**:

```js
const limit  = Math.min(parseInt(req.query.limit  ?? '50', 10), 200);
const offset = parseInt(req.query.offset ?? '0', 10);
```
`Math.min(..., 200)` caps the limit at 200. Without this, a client could request `limit=999999` and try to load millions of rows — potentially crashing the database and the server. Default of 50 is enough for most dashboards.

---

## `src/api/routes/health.js`

**What it does**: A single endpoint `GET /health` that checks whether both Redis and PostgreSQL are reachable and reports overall system health.

**Why it exists**: In production, load balancers and orchestration systems (Kubernetes) continuously check health endpoints to decide:
- Should I route traffic to this instance?
- Should I restart this instance?
- Is this deployment healthy enough to complete?

**What breaks if deleted**: No way for infrastructure to know if the app is healthy. Kubernetes would route traffic to broken instances. Deployments with database connection issues would appear successful.

**Key code explained**:

```js
const [redis, postgres] = await Promise.all([redisHealth(), pgHealth()]);
```
Both health checks run simultaneously. Why wait for one if the other is independent?

```js
const status = redis && postgres ? 'ok' : 'degraded';
res.status(status === 'ok' ? 200 : 503).json({...});
```
HTTP 503 (Service Unavailable) tells load balancers "stop sending traffic here". HTTP 200 says "healthy, keep routing traffic." This is the mechanism by which infrastructure can automatically respond to database outages.

---

## `src/api/routes/metrics.js` and `src/api/routes/workers.js`

**What they do**: Thin route files that delegate to `metricsService` and return JSON.

**Why they exist**: Separate route files for different API resources keep the codebase organized. Even though these are short, they serve distinct API endpoints.

**`metrics.js`**: Calls `metricsService.getMetrics()` and returns queue counts, worker counts, and hourly throughput.

**`workers.js`**: Calls `metricsService.getWorkers()` and returns the list of all registered workers with their current status and last heartbeat.

---

## `src/worker/handlers/exampleHandler.js`

**What it does**: A sample job handler that simulates 100ms of async work and returns a result.

**Why it exists**: It demonstrates the exact interface every handler must follow: an async function that receives `(payload, jobId)` and returns a result object (or throws an error to trigger a retry). It's also used by the integration tests, which submit `type: 'example'` jobs.

**What breaks if deleted**: Integration tests fail because they submit `type: 'example'` jobs and the worker finds no handler. The `worker.js` throws "No handler for type: example."

**Key code explained**:

```js
async function exampleHandler(payload, jobId) {
  logger.info({ jobId, payload }, 'exampleHandler processing');
  await new Promise(resolve => setTimeout(resolve, 100));  // Simulate async work
  return { processed: true, at: new Date().toISOString() };
}
```
`setTimeout` wrapped in a Promise simulates async work (like an API call or database query) without actually doing anything. The return value `{ processed: true, at: ... }` gets saved to the `result` column in PostgreSQL by the worker.

**The handler contract** (what every handler must follow):
- Input: `(payload: object, jobId: string)`
- On success: return any serializable object
- On failure: throw an Error — BullMQ will retry the job
- The `jobId` is available if you need to look up extra context

---

## `src/worker/worker.js`

**What it does**: Creates a single BullMQ Worker that picks up jobs from Redis, executes the right handler, and updates PostgreSQL with the result.

**Why it exists**: This is where the actual work happens. Without workers, jobs sit in the queue forever — accepted but never executed.

**What breaks if deleted**: Workers cannot be created. Jobs are accepted and queued but never processed. Status stays `pending` forever.

**Key code explained**:

```js
const HANDLERS = {
  'example': require('./handlers/exampleHandler'),
  // 'send-email': require('./handlers/sendEmailHandler'),
};
```
A **dispatch table** (also called a strategy pattern or registry). When a job of type `'example'` arrives, the system looks up `HANDLERS['example']` and calls it. Adding a new job type means adding one line here. No if/else chains or switch statements needed.

**The main processing function**:

```js
async (bullJob) => {
  const { jobId, type, payload } = bullJob.data;
```
BullMQ passes its internal job object. The actual application data is in `bullJob.data`, which was set when we called `queue.add(type, { jobId, type, payload }, ...)`.

```js
  await jobRepo.updateStatus(jobId, 'processing', {
    worker_id: workerId,
    attempts: bullJob.attemptsMade + 1,
  });
  await workerRepo.setCurrentJob(workerId, jobId);
```
**Two writes before doing any work**: PostgreSQL is updated to `processing` and the worker is marked as busy. This means the dashboard immediately reflects that work has started, even if the job takes minutes.

```js
  const handler = HANDLERS[type];
  if (!handler) throw new Error(`No handler registered for job type: ${type}`);
  const result = await handler(payload, jobId);
```
Look up the handler. Throw if not found — this causes BullMQ to mark the job failed (and retry it). Run the handler. If the handler throws, BullMQ catches it and triggers the retry logic.

```js
  await jobRepo.updateStatus(jobId, 'completed', { result });
  await workerRepo.setCurrentJob(workerId, null);
```
**Two writes after success**: Mark job completed with result, mark worker idle again.

**The failed event handler**:

```js
worker.on('failed', async (bullJob, err) => {
  const isExhausted = bullJob.attemptsMade >= bullJob.opts.attempts;

  if (isExhausted) {
    await jobRepo.updateStatus(jobId, 'failed', { last_error: err.message });
  } else {
    await jobRepo.updateStatus(jobId, 'pending', { last_error: err.message });
  }
  await workerRepo.setCurrentJob(workerId, null);
});
```
This is critical. When a job attempt fails:
- If retries remain: set PostgreSQL back to `pending` (BullMQ will retry via Redis)
- If all retries exhausted: set PostgreSQL to `failed` (permanent failure)

Without this, a failed job would stay in `processing` status in PostgreSQL forever, even as BullMQ retries it.

`bullJob.attemptsMade >= bullJob.opts.attempts` — `opts.attempts` is the total attempts configured (e.g., 4 for 3 retries). When `attemptsMade` reaches that number, no more retries will happen.

---

## `src/worker/workerPool.js`

**What it does**: Starts N worker instances, registers them in the database, maintains heartbeats, detects dead workers, and handles graceful shutdown.

**Why it exists**: You don't want just one worker — you want multiple running in parallel to process jobs concurrently. This file is the "manager" that creates and supervises all the workers.

**What breaks if deleted**: Cannot start multiple workers. The `npm run worker` command has nothing to run. Only one worker could be started manually, and it would have no heartbeat or dead-worker detection.

**Key code explained**:

```js
for (let i = 1; i <= config.workerConcurrency; i++) {
  const workerId = `worker-${process.pid}-${i}`;
```
`process.pid` is the operating system process ID — unique per running process. If two Node.js processes run the worker pool (e.g., two Docker containers), they have different PIDs, so worker IDs don't collide: `worker-1234-1` vs `worker-5678-1`.

```js
  await workerRepo.upsert(workerId, 'idle');
  const worker = createWorker(workerId);
```
Register the worker in PostgreSQL, then create the BullMQ worker instance. Order matters: register in Postgres first so the record exists before the worker starts picking up jobs.

```js
  const interval = setInterval(async () => {
    await workerRepo.heartbeat(workerId).catch(() => {});
  }, HEARTBEAT_INTERVAL_MS);  // every 10 seconds
```
Every 10 seconds, update the `last_heartbeat` timestamp in PostgreSQL. `.catch(() => {})` swallows errors — if the database is briefly unavailable, the heartbeat fails silently. The worker keeps running. If the database stays down long enough, the worker eventually gets marked dead.

```js
const stalledInterval = setInterval(async () => {
  await workerRepo.markDead(DEAD_WORKER_THRESHOLD_S).catch(() => {});
}, HEARTBEAT_INTERVAL_MS * 2);  // every 20 seconds
```
Every 20 seconds, scan for workers whose heartbeat is older than 30 seconds. A healthy worker updates every 10 seconds, so it needs to miss 3 consecutive heartbeats before being marked dead. This prevents false positives from brief delays.

**Graceful shutdown**:

```js
async function shutdown() {
  heartbeatIntervals.forEach(clearInterval);
  clearInterval(stalledInterval);
  await Promise.all(workers.map(w => w.close()));
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
```
When the process receives SIGTERM (from Kubernetes or `kill`) or SIGINT (from Ctrl+C):
1. Stop all heartbeat timers
2. Call `worker.close()` on each BullMQ worker

`worker.close()` is graceful — it waits for the currently-running job to finish before stopping. Without this, a job mid-execution would be interrupted and left stuck in `processing` status in PostgreSQL.

---

## `src/index.js`

**What it does**: The application entry point. Runs migrations, starts the worker pool, and starts the HTTP server.

**Why it exists**: Something has to be the starting point that pulls everything together. This is the file `node src/index.js` runs.

**What breaks if deleted**: The application cannot start at all.

**Key code explained**:

```js
async function main() {
  logger.info('Running database migrations...');
  await migrate();
  await startWorkerPool();
  const app = createServer();
  app.listen(config.port, () => logger.info({ port: config.port }, 'API server listening'));
}
```
**The order is deliberate**:
1. `migrate()` first — tables must exist before workers or the API try to use them
2. `startWorkerPool()` second — workers register in the `workers` table (which now exists)
3. `createServer()` and `listen()` last — by the time HTTP traffic arrives, everything else is ready

```js
main().catch(err => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
```
If any startup step fails, the promise rejects. This catches it at the top level and exits with code 1 (failure). Process managers (PM2, Kubernetes) use exit codes to decide whether to restart the process. Exit code 0 means success; anything else means failure.

---

## `dashboard/index.html`

**What it does**: The monitoring dashboard's HTML structure — the visual layout of cards, tables, and elements that the JavaScript fills with data.

**Why it exists**: Provides a human-readable view of the system's state without needing to run curl commands. Essential for monitoring and debugging.

**What breaks if deleted**: The dashboard URL returns a blank page or 404. No visual monitoring.

**Key elements explained**:

```html
<div class="card"><h2>Pending</h2><div class="value pending" id="stat-pending">—</div></div>
```
Six stat cards, each with a unique `id` attribute. JavaScript uses these IDs to inject values. Initial content is `—` (em dash) to show "loading" state before first data fetch.

The CSS uses a dark theme (`background: #0f172a`), system fonts, and color-coded status indicators:
- Blue for pending (neutral, waiting)
- Yellow for processing (active)
- Green for completed (success)
- Red for failed (problem)
- Gray for cancelled (neutral, done)

---

## `dashboard/dashboard.js`

**What it does**: Fetches live data from the API and updates the dashboard HTML every 3 seconds.

**Why it exists**: Static HTML can only show what was there at page load. This script makes the dashboard live — it keeps fetching and updating without requiring a page refresh.

**What breaks if deleted**: Dashboard shows the loading dash `—` forever. No live data.

**Key code explained**:

```js
const POLL_INTERVAL = 3000;
```
Fetch every 3 seconds. A tradeoff: too frequent (100ms) = excessive API calls; too infrequent (30s) = stale data. 3 seconds is fresh enough to watch a job complete in near real-time.

```js
async function refresh() {
  const [metrics, workersData] = await Promise.all([
    fetchJSON('/api/metrics'),
    fetchJSON('/api/workers'),
  ]);
```
Both API calls run in parallel. Uses the native browser `fetch` API (no libraries needed).

```js
function timeAgo(dateStr) {
  const secs = Math.floor((Date.now() - new Date(dateStr)) / 1000);
  if (secs < 60)  return `${secs}s ago`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  return `${Math.floor(secs / 3600)}h ago`;
}
```
Converts a UTC timestamp to relative time. "Last heartbeat: 8s ago" is immediately meaningful; `"2024-06-15T14:23:11.000Z"` is not.

```js
tbody.innerHTML = workersData.workers.map(w => `
  <tr>
    <td>${w.id}</td>
    <td>${statusBadge(w.status)}</td>
    <td>${w.current_job_id ?? '—'}</td>
    <td>${timeAgo(w.last_heartbeat)}</td>
  </tr>
`).join('');
```
Template literals build HTML rows dynamically. `.map()` transforms each worker object into an HTML row string. `.join('')` combines them into one string. Assigned to `innerHTML` to replace the table content.

---

## `tests/helpers/testDb.js`

**What it does**: Provides setup and teardown functions for tests that need a real database.

**Why it exists**: Every test that touches the database needs the schema to exist and needs a clean slate between tests. Centralizing this logic means every test file can just call `setupTestDb()`, `cleanDb()`, `closeDb()` without duplicating the setup code.

**What breaks if deleted**: Every test file would need to duplicate the setup logic, or they'd fail because the database schema doesn't exist.

**Key code explained**:

```js
async function cleanDb() {
  await query('DELETE FROM workers');
  await query('DELETE FROM jobs');
}
```
Order matters: delete workers first, then jobs. The `workers` table has a foreign key referencing `jobs`. Deleting `jobs` first would violate the constraint (workers reference jobs that no longer exist). Deleting workers first removes the references, then jobs can be safely deleted.

---

## `tests/helpers/testQueue.js`

**What it does**: Provides a function to clear the Redis queue between integration tests.

**Why it exists**: Integration tests that submit jobs to the real Redis queue need to reset it between tests. Otherwise jobs from test 1 could be picked up during test 2, causing interference.

**What breaks if deleted**: Integration tests might pick up jobs from previous tests, causing flaky or incorrect test results.

**Key code**:

```js
async function flushQueue() {
  const queue = getQueue();
  await queue.obliterate({ force: true });
}
```
`obliterate({ force: true })` removes ALL data from the BullMQ queue in Redis — including waiting, active, delayed, and failed jobs. This is the nuclear option, appropriate only in tests.

---

## `tests/unit/config.test.js`

**What it does**: Tests that the configuration module correctly reads env vars, validates them, applies defaults, and throws appropriate errors for invalid values.

**Why it exists**: Config bugs are sneaky — misconfigured env vars cause mysterious failures. Testing config explicitly catches these early.

**Key technique**:

```js
beforeEach(() => {
  jest.resetModules();
  process.env = { ...originalEnv };
});
```
`jest.resetModules()` clears Node's module cache. Config is evaluated when the module is loaded, not on every function call. To test different env var combinations, you need to reload the module fresh each time. `process.env = { ...originalEnv }` resets env vars to their original state before each test.

---

## `tests/unit/jobRepository.test.js`

**What it does**: Tests every function in `jobRepository.js` against a real PostgreSQL database.

**Why it uses a real database (not mocks)**: Repository tests need to verify actual SQL queries. A mock would only test that you called the function — it wouldn't catch SQL syntax errors, wrong column names, or incorrect query logic.

---

## `tests/unit/jobService.test.js`

**What it does**: Tests the business logic in `jobService.js` with a real database but a mocked queue.

**Why mock the queue but not the database**:

```js
jest.mock('../../src/queue/jobQueue', () => ({
  enqueue: jest.fn().mockResolvedValue(undefined),
  remove:  jest.fn().mockResolvedValue(true),
}));
```
The queue is mocked because:
1. Unit tests shouldn't need Redis running
2. These tests are about service logic (idempotency, status validation), not queue behavior
3. You can assert what was passed to the queue: `expect(enqueue).toHaveBeenCalledWith(job.id, ...)`

The database is NOT mocked because:
1. Service tests need to verify real idempotency (checking for existing keys)
2. You need to create real job records to test status transitions

---

## `tests/unit/metricsService.test.js`

**What it does**: Tests `metricsService.js` with all dependencies mocked.

**Why everything is mocked here**:

```js
jest.mock('../../src/db/repositories/jobRepository', () => ({
  countByStatus: jest.fn().mockResolvedValue({ pending: 5, processing: 2, ... }),
  ...
}));
```
`metricsService` only aggregates data — it doesn't have complex logic like idempotency or state transitions. The only thing worth testing is: "given these counts from the repos, does the service return the correctly structured metrics object?" Mocking the repos lets you control exactly what data comes in and verify exactly what comes out.

---

## `tests/unit/workerRepository.test.js`

**What it does**: Tests `workerRepository.js` functions against a real database — upsert, heartbeat, listAll, and markDead.

**The markDead test**:

```js
await query(`UPDATE workers SET last_heartbeat = NOW() - INTERVAL '60 seconds' WHERE id = $1`, ['worker-1']);
await workerRepo.markDead(30);
const worker = await workerRepo.findById('worker-1');
expect(worker.status).toBe('dead');
```
Manually backdates the heartbeat by 60 seconds, then calls markDead with a 30-second threshold. The worker should be marked dead. This is a realistic test of the dead-worker detection logic.

---

## `tests/integration/jobs.api.test.js`

**What it does**: Tests the entire HTTP API end-to-end using `supertest`. Real Express server, real Postgres, real Redis queue.

**Why it exists**: Unit tests mock dependencies and test logic in isolation. Integration tests verify the parts work correctly together. This catches bugs like: middleware mounted in wrong order, route parameter parsing issues, or service-layer errors not reaching the error handler correctly.

**Key technique**:

```js
const app = createServer();  // No .listen() — supertest handles binding
const res = await request(app).post('/api/jobs').send(validJob);
```
`supertest` creates a temporary server internally for the duration of the test. No port binding required. `request(app).post('/api/jobs').send(validJob)` mimics exactly what a real HTTP client would do.

---

## `tests/integration/db.test.js`

**What it does**: Verifies that database migrations run correctly by checking that the expected tables and columns exist.

**Why it exists**: Migration bugs are catastrophic — a bad migration can corrupt the schema in production. Testing that migrations create the expected structure catches these bugs early.

---

## `jest.config.js`

**What it does**: Configures the Jest test runner — which files are tests, how long tests can run, what environment to use.

**Why it exists**: Jest needs to know where your tests are and how to run them. Without this, `npm test` wouldn't know what to execute.

**Key settings**:

```js
testTimeout: 30000,
```
Integration tests connect to real databases and Redis, which can be slow on first connection. 30 seconds prevents false timeout failures in slow environments.

---

## `docker-compose.yml`

**What it does**: Defines a local development environment with PostgreSQL, Redis, and the application — all in Docker containers that connect to each other.

**Why it exists**: Without Docker Compose, every developer would need to install and configure PostgreSQL and Redis manually, with matching versions. Docker Compose makes the entire development environment reproducible with one command: `docker-compose up`.

**Key detail**:

```yaml
app:
  depends_on:
    postgres:
      condition: service_healthy
```
The app container doesn't start until PostgreSQL passes its health check (`pg_isready -U jobs`). Without `condition: service_healthy`, Docker starts containers in order but doesn't wait for them to be ready — the app would try to connect to Postgres before Postgres is accepting connections, causing startup failures.

---

## `Dockerfile`

**What it does**: Instructions for building a Docker container image of the application.

**Why it exists**: Docker containers are the standard way to package and deploy Node.js applications. They ensure the app runs identically everywhere.

**Key security detail**:

```dockerfile
RUN addgroup -g 1001 -S nodejs && adduser -S nodejs -u 1001
...
USER nodejs
```
The application runs as a non-root user. By default, Docker containers run as root, which is a security risk — if an attacker exploits the app, they get root privileges inside the container. Running as a restricted user limits the damage.

```dockerfile
RUN npm ci --omit=dev
```
`npm ci` is deterministic (uses exact versions from `package-lock.json`). `--omit=dev` skips development dependencies (Jest, supertest, etc.) — not needed in production, and including them increases image size and attack surface.

---

# Section 4: How Everything Connects

## Text Diagram

```
╔══════════════════════════════════════════════════════════════════╗
║                         CLIENT (curl/app)                        ║
╚══════════════════════════════════════════════════════════════════╝
                                  │
                    HTTP POST /api/jobs
                                  │
                                  ▼
╔══════════════════════════════════════════════════════════════════╗
║                       EXPRESS HTTP SERVER                        ║
║                                                                  ║
║  express.json()  →  validate(schema)  →  route handler          ║
║                                              │                   ║
║  /health    /api/jobs    /api/metrics    /api/workers            ║
╚══════════════════════════════════════════════════════════════════╝
                                  │
                       jobService.enqueue()
                                  │
               ┌──────────────────┴────────────────────┐
               │                                        │
               ▼                                        ▼
╔═════════════════════════╗            ╔════════════════════════════╗
║       POSTGRESQL        ║            ║      REDIS / BULLMQ        ║
║                         ║            ║                            ║
║  jobs table             ║            ║  'jobs' queue              ║
║  ┌─────────────────┐   ║            ║  ┌──────────────────────┐  ║
║  │ id: uuid        │   ║            ║  │ jobId: same UUID      │  ║
║  │ status: pending │   ║            ║  │ type: "example"       │  ║
║  │ type: example   │   ║            ║  │ priority: -5          │  ║
║  │ payload: {...}  │   ║            ║  │ attempts remaining: 3 │  ║
║  └─────────────────┘   ║            ║  └──────────────────────┘  ║
║                         ║            ║                            ║
║  workers table          ║            ╚════════════════════════════╝
║  ┌─────────────────┐   ║                         │
║  │ id: worker-1    │   ║                         │ BullMQ delivers
║  │ status: busy    │   ║                         │
║  │ current_job: X  │   ║                         ▼
║  └─────────────────┘   ║            ╔════════════════════════════╗
║                         ║            ║       WORKER POOL          ║
╚═════════════════════════╝            ║                            ║
          ▲  ▲                        ║  worker-PID-1  (concurrency:1) ║
          │  │   writes status        ║  worker-PID-2  (concurrency:1) ║
          │  └────────────────────────║  worker-PID-3  (concurrency:1) ║
          │         updates           ║                            ║
          └───────────────────────────║  HANDLER REGISTRY:         ║
              heartbeat every 10s     ║  "example" → exampleHandler║
                                      ║  "email"   → emailHandler  ║
                                      ╚════════════════════════════╝
                                                   │
                                      Dashboard polls every 3s
                                                   │
                                                   ▼
                                      ╔════════════════════════╗
                                      ║    DASHBOARD (browser) ║
                                      ║  /dashboard            ║
                                      ╚════════════════════════╝
```

---

## The Journey of a Single Job

Let's trace exactly what happens when someone calls `POST /api/jobs` with:

```json
{
  "type": "send-invoice",
  "idempotency_key": "invoice-order-789",
  "payload": { "customer_email": "alice@example.com", "amount": 1500 },
  "priority": 5,
  "max_retries": 3
}
```

### Step 1 — Express receives the request
`server.js` has `app.use(express.json())` which parses the JSON body into `req.body`.

### Step 2 — Validation middleware runs
`validate(enqueueSchema)` checks:
- Is `type` a string under 255 chars? ✓
- Is `idempotency_key` provided? ✓
- Is `priority` between 0 and 100? ✓
- Is `max_retries` between 0 and 10? ✓
`req.body` is replaced with the validated + defaulted value. `next()` is called.

### Step 3 — Route handler calls service
```js
const job = await jobService.enqueue(req.body);
```

### Step 4 — Idempotency check
```js
const existing = await jobRepo.findByIdempotencyKey('invoice-order-789');
```
If this returns `null` (first time): proceed to create.
If it returns a job: return it immediately — no duplicate created.

### Step 5 — Write to PostgreSQL
```js
const job = await jobRepo.create({ ... });
```
PostgreSQL inserts a row:
```
id: "550e8400-e29b-41d4-a716-446655440000"
idempotency_key: "invoice-order-789"
type: "send-invoice"
status: "pending"
priority: 5
created_at: 2024-06-15T14:23:11.000Z
```

### Step 6 — Write to Redis (BullMQ)
```js
await queue.enqueue(job.id, 'send-invoice', payload, {
  priority: -5,      // negated
  maxRetries: 3,
  scheduledAt: null,
});
```
BullMQ adds the job to Redis with job ID = the same PostgreSQL UUID.

### Step 7 — Response sent to client
```json
HTTP 201 Created
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "type": "send-invoice",
  "status": "pending",
  "priority": 5,
  ...
}
```
The client now has the job ID. They can poll `GET /api/jobs/550e8400-...` to check progress.

---

### Step 8 — Worker picks it up
One of the 3 workers in the pool is waiting on Redis. BullMQ delivers the job. The worker receives `bullJob` with `bullJob.data = { jobId, type, payload }`.

### Step 9 — PostgreSQL updated to "processing"
```js
await jobRepo.updateStatus(jobId, 'processing', { worker_id: 'worker-1234-2', attempts: 1 });
await workerRepo.setCurrentJob('worker-1234-2', jobId);
```
Now PostgreSQL shows:
```
status: "processing"
started_at: 2024-06-15T14:23:11.450Z
worker_id: "worker-1234-2"
```

### Step 10 — Handler executes
```js
const handler = HANDLERS['send-invoice'];  // Not found in example — would throw
const result = await handler(payload, jobId);
```
In the real project with `exampleHandler`, this waits 100ms and returns `{ processed: true, at: "..." }`.

### Step 11a — Success path
```js
await jobRepo.updateStatus(jobId, 'completed', { result });
await workerRepo.setCurrentJob(workerId, null);
```
PostgreSQL:
```
status: "completed"
completed_at: 2024-06-15T14:23:11.553Z
result: { "processed": true, "at": "2024-06-15T14:23:11.553Z" }
```
Worker is now idle, ready for next job.

### Step 11b — Failure path
Handler throws an Error. BullMQ catches it. The `failed` event fires:
- If retries remain: PostgreSQL → `pending`, BullMQ waits (exponential backoff) then redelivers
- If all retries exhausted: PostgreSQL → `failed`, `last_error` set

### The whole time — heartbeats tick
Every 10 seconds, each worker sends:
```js
await workerRepo.heartbeat('worker-1234-2');
```
The dashboard sees the updated `last_heartbeat` and shows "3s ago" instead of "stale".

---

# Section 5: Interview Questions & Answers

## Q1: Why do you use both PostgreSQL and Redis? Isn't one enough?

**Answer:**
They serve different purposes and complement each other's weaknesses.

PostgreSQL is the **source of truth** — durable, ACID-compliant, never loses committed data. It stores the complete history of every job with all status transitions, timestamps, and results. You can audit what happened, query by any field, and never lose a job record. However, PostgreSQL is too slow and too heavy for the high-frequency queue operations BullMQ needs: locking, pub/sub notifications, atomic dequeue operations.

Redis is the **fast dispatch layer** — it delivers jobs to workers in microseconds, handles atomic job locking to prevent double-processing, and can notify workers the instant a new job arrives (instead of polling). But Redis stores data in memory by default, so data can be lost if Redis restarts without persistence configured.

Together: jobs are permanently recorded in Postgres (never lost), efficiently dispatched through Redis (never slow). If Redis loses all data, we can rebuild from Postgres. This is called the **dual-write pattern**.

---

## Q2: Explain how idempotency is implemented. What happens if two identical requests arrive at the same millisecond?

**Answer:**
Idempotency is implemented at two levels:

**Application level**: Before creating a job, `jobService.enqueue()` calls `jobRepo.findByIdempotencyKey(key)`. If found, the existing job is returned immediately without creating a new one or touching Redis.

**Database level**: The `jobs` table has a `UNIQUE` constraint on `idempotency_key`. If two requests race past the application-level check simultaneously (both see "not found"), both try to INSERT. PostgreSQL's constraint ensures only one succeeds — the other gets a unique violation error. The service layer handles this by treating the constraint violation as "already exists" and fetching the existing record.

In the current implementation, the database constraint is the safety net. A more robust version would catch the Postgres unique violation error and retry with a `findByIdempotencyKey` lookup.

---

## Q3: What happens when a worker crashes mid-job?

**Answer:**
This is exactly what job locking is designed for.

When a worker picks up a job, BullMQ atomically sets a lock in Redis with a 30-second TTL (`lockDuration: 30000`). While the lock exists, no other worker can claim the job. The worker must actively renew this lock while processing.

If the worker crashes:
1. The lock expires after 30 seconds
2. BullMQ's stall checker (running every 5 seconds, `stalledInterval`) detects the lock is gone
3. BullMQ moves the job back to the waiting queue
4. Another worker picks it up

In PostgreSQL, the job is still showing `processing` with the crashed worker's ID. When the new worker picks it up, it updates PostgreSQL with the new worker's ID and increments `attempts`. The `failed` event never fires (the worker crashed), so the PostgreSQL cleanup (`workerRepo.setCurrentJob(workerId, null)`) for the dead worker is handled separately by the dead-worker detection loop, which eventually marks the worker `dead` when its heartbeat goes stale.

This is why at-least-once delivery is the guarantee — the job will run again (possibly twice if the first run partially completed before the crash). Handlers should be written to be idempotent.

---

## Q4: Why is priority negated when adding to BullMQ?

**Answer:**
BullMQ internally stores jobs in a Redis sorted set (ZSET). In a ZSET, items with **lower scores** have higher priority — they come out first. This is like a sports leaderboard where 1st place is "better" than 100th place.

Our API uses the opposite convention: `priority: 100` means "most urgent". If we passed this directly to BullMQ, priority 100 would be treated as lowest priority.

The fix: negate the priority. Priority 100 becomes score -100 in BullMQ. Priority 0 becomes 0. Since -100 < 0, the priority 100 job comes out first, matching our API's semantics.

This is a simple mathematical translation between two different conventions, implemented in one place (`jobQueue.js`) so the rest of the codebase never needs to think about BullMQ's internal ordering.

---

## Q5: How does exponential backoff work in this system? Why not retry immediately?

**Answer:**
Exponential backoff means each retry waits longer than the previous one: 1s → 2s → 4s → 8s → 16s...

It's configured in BullMQ:
```js
backoff: { type: 'exponential', delay: config.retry.baseDelayMs }  // 1000ms
```
BullMQ calculates the delay automatically based on attempt number.

**Why not retry immediately?** Consider a job that fails because an external payment API is overloaded. Retrying immediately:
- Makes 4 retries in the first second
- Hammers the already-overloaded API
- Adds more load, making recovery take longer
- Job fails permanently when it could have succeeded if it had waited

Exponential backoff gives the external system time to recover. By the time the 4th retry happens (16 seconds later), the API is likely recovered. The pattern also prevents "thundering herd" — if 1000 jobs all fail at once and all retry immediately, they create a spike that causes more failures.

The `retry.maxDelayMs: 30000` caps the delay at 30 seconds so it doesn't grow to hours for systems with many retries.

---

## Q6: Explain the layered architecture and why it matters.

**Answer:**
The codebase has four distinct layers:

1. **Routes** (`src/api/routes/`) — Handle HTTP: parse request, call service, send response. Know nothing about SQL or Redis.
2. **Services** (`src/services/`) — Business logic: idempotency rules, state transition rules, data aggregation. Know nothing about HTTP or SQL.
3. **Repositories** (`src/db/repositories/`) — Data access: SQL queries. Know nothing about HTTP or business rules.
4. **Infrastructure** (`src/db/pgClient.js`, `src/queue/`) — Connections and clients. Know nothing about business logic.

**Why this matters:**
- **Testability**: Services can be tested by mocking repositories. No database needed. Repositories can be tested without HTTP. Each layer is independently testable.
- **Single responsibility**: Each layer has one job and one reason to change. If you switch from PostgreSQL to MongoDB, only the repository layer changes. If you change business rules, only the service layer changes.
- **Readability**: Anyone reading `jobService.js` sees business rules in plain JavaScript, not tangled with SQL strings or HTTP parsing.
- **Reusability**: The same service can be called from an HTTP route, a CLI command, or a cron job — the service doesn't know or care.

---

## Q7: How does the dead worker detection system work?

**Answer:**
It's a three-part system:

**Part 1 — Heartbeat emission**: Each worker runs `setInterval(() => workerRepo.heartbeat(workerId), 10_000)`. Every 10 seconds, it updates `last_heartbeat = NOW()` in PostgreSQL for its row.

**Part 2 — Stale detection**: The worker pool runs another `setInterval(() => workerRepo.markDead(30), 20_000)`. Every 20 seconds, it marks any worker whose `last_heartbeat` is older than 30 seconds as `dead`.

**Part 3 — Threshold calculation**: 30-second threshold with 10-second heartbeat means a healthy worker sends 3 heartbeats per threshold window. A worker must miss 3+ consecutive heartbeats to be marked dead. This prevents false positives from brief delays.

**What "dead" means**: It's a database status change. Dead workers are visible in the dashboard. Their jobs are not automatically reassigned — BullMQ's own lock expiry mechanism handles job reassignment. The dead status is primarily for observability: "worker-1234-2 died at 14:45, it was processing job X — that job will retry."

**Limitation**: If the entire PostgreSQL goes down, heartbeats fail silently (`.catch(() => {})`) and no workers get marked dead. This is correct behavior — the database being down isn't a worker being dead.

---

## Q8: How do you ensure no two workers process the same job simultaneously?

**Answer:**
Three layers of protection:

**Layer 1 — BullMQ atomic dequeue**: When a worker asks for a job, BullMQ uses a Redis Lua script that atomically moves the job from "waiting" to "active" and sets a lock — all in one Redis operation. Redis executes Lua scripts atomically, so two workers executing this simultaneously get different jobs.

**Layer 2 — BullMQ distributed lock**: Once a worker holds a job, a lock key exists in Redis with a 30-second TTL. Any other worker that somehow got the same job ID would check this lock and see it's taken.

**Layer 3 — Worker concurrency: 1**: Each BullMQ Worker instance is configured with `concurrency: 1`. So one worker handles one job at a time. The pool creates N workers instead of one worker with concurrency N, which simplifies the logic inside each worker.

The weak point is the 30-second lock duration. A job that takes longer than 30 seconds without renewing its lock could be picked up by a second worker while the first is still running. BullMQ renews locks automatically while the job is in progress, so this is only a concern if BullMQ's internal renewal fails.

---

## Q9: Why are tests run with `--runInBand`? What would happen without it?

**Answer:**
Jest by default runs test files in parallel using worker processes (one file per worker). This is great for speed, but causes problems here.

Multiple test files (`jobRepository.test.js`, `jobService.test.js`, `jobs.api.test.js`) all connect to the same PostgreSQL database and clear it with `DELETE FROM jobs` between tests.

Without `--runInBand`, this happens:
1. `jobRepository.test.js` creates a job
2. `jobService.test.js` runs `cleanDb()` and deletes it
3. `jobRepository.test.js` tries to find the job — it's gone
4. Test fails intermittently (race condition)

`--runInBand` forces Jest to run all test files sequentially in the same process. No parallelism, no races. Tests take longer but produce reliable results.

**The `--forceExit` flag**: Without it, after all tests complete, the process stays alive because the PostgreSQL connection pool keeps the Node.js event loop open. The pool waits for potential future queries. Jest would hang forever. `--forceExit` kills the process after tests complete. The `afterAll` hooks call `closeDb()` to close connections cleanly, but `--forceExit` ensures Jest exits even if a connection pool somehow stays open.

---

## Q10: If you had to scale this system to handle 10x more jobs, what would you change?

**Answer:**
Several changes, in order of impact:

**1. Separate API and workers into different services**: Currently, `index.js` runs both in one process. Under high load, a CPU-intensive job handler competes with the API server for CPU time. Running them as separate Docker containers with independent scaling lets you add more worker pods without scaling the API, and vice versa.

**2. Increase `WORKER_CONCURRENCY`**: The simplest lever. Going from 3 to 10 workers multiplies throughput. Limited by PostgreSQL connection pool size and the amount of work each handler does.

**3. Increase the PostgreSQL connection pool**: With more workers, each worker needs database connections. Raise `max` in `pgClient.js` and ensure Postgres has enough `max_connections` (requires Postgres configuration change or using a connection pooler like PgBouncer).

**4. Add database indexes for new query patterns**: As the `jobs` table grows to millions of rows, queries that aren't indexed become slow. Add indexes for any new filter patterns (`type`, `worker_id`, `created_at` ranges).

**5. Use a read replica for metrics queries**: Metrics aggregation queries (`COUNT(*) GROUP BY status`) are expensive on large tables. Running them on a read replica keeps them from competing with write traffic on the primary.

**6. Add BullMQ's `Queue.pause()` and rate limiting**: Under extreme load, you might need to throttle job submission rates or pause specific job types.

**7. Partition the jobs table**: PostgreSQL table partitioning by `created_at` (monthly partitions) keeps individual partition sizes manageable and speeds up queries filtered by date range.

**What wouldn't change**: The architecture, the dual-write pattern, the idempotency mechanism, the handler registry — these scale horizontally without redesign. The fundamental design choices were made with scale in mind.

---

*End of LEARN.md — Study this carefully. Every concept here is something you built and can speak to from direct experience.*
