CREATE TABLE IF NOT EXISTS "subscription_job_schedule" (
  "job" text PRIMARY KEY,
  "schedule" text NOT NULL,
  "next_due" timestamptz NOT NULL,
  "retrying" boolean NOT NULL DEFAULT false
);
