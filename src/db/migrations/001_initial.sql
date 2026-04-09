CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS jobs (
  id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key  VARCHAR(255) UNIQUE NOT NULL,
  type             VARCHAR(255) NOT NULL,
  payload          JSONB        NOT NULL DEFAULT '{}',
  priority         INTEGER      NOT NULL DEFAULT 0,
  status           VARCHAR(50)  NOT NULL DEFAULT 'pending',
  attempts         INTEGER      NOT NULL DEFAULT 0,
  max_retries      INTEGER      NOT NULL DEFAULT 3,
  scheduled_at     TIMESTAMPTZ,
  started_at       TIMESTAMPTZ,
  completed_at     TIMESTAMPTZ,
  failed_at        TIMESTAMPTZ,
  cancelled_at     TIMESTAMPTZ,
  last_error       TEXT,
  result           JSONB,
  worker_id        VARCHAR(255),
  created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_jobs_status       ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_jobs_scheduled    ON jobs(scheduled_at) WHERE scheduled_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_jobs_idempotency  ON jobs(idempotency_key);

CREATE TABLE IF NOT EXISTS workers (
  id              VARCHAR(255) PRIMARY KEY,
  status          VARCHAR(50)  NOT NULL DEFAULT 'idle',
  current_job_id  UUID         REFERENCES jobs(id) ON DELETE SET NULL,
  last_heartbeat  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  started_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
