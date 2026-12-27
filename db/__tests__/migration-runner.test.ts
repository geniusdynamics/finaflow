import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import pg from "pg";
import { expect, it } from "vitest";

const deferred = "0017_steep_tarantula.sql";
const identity = "0039_instance_identity.sql";
const schedule = "0040_subscription_job_schedule.sql";
const extra = "0000_flawless_jack_murdock.sql";

it("installs fresh and upgrades historical databases without running concurrent index DDL", async () => {
  const url = new URL(process.env.DATABASE_URL!);
  const admin = new pg.Client({ connectionString: url.href });
  const name = `migration_test_${randomUUID().replaceAll("-", "")}`;
  url.pathname = `/${name}`;
  const client = new pg.Client({ connectionString: url.href });
  const run = () => spawnSync(process.execPath, ["--import", "tsx", "scripts/run-migrations.ts"], {
    env: { ...process.env, DATABASE_URL: url.href },
    encoding: "utf8",
  });
  const history = async () => (await client.query("SELECT * FROM drizzle_schema ORDER BY id")).rows;
  const indexNames = Array.from(readFileSync(`db/migrations/${deferred}`, "utf8")
    .matchAll(/CREATE INDEX CONCURRENTLY IF NOT EXISTS "([^"]+)"/g), match => match[1]);
  const indexes = async () => (await client.query(
    "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY($1) ORDER BY indexname",
    [indexNames],
  )).rows;

  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    await client.connect();
    const fresh = run();
    expect(fresh.status, fresh.stderr).toBe(0);
    expect(fresh.stderr).toContain(`[DEFERRED] ${deferred}`);
    expect((await history()).map(row => row.name)).toContain("0017_add_bills_entered_by.sql");
    await client.query("DROP TABLE instance_identity, subscription_job_schedule");
    await client.query("DELETE FROM drizzle_schema WHERE name = ANY($1)", [[identity, schedule]]);
    await client.query("INSERT INTO drizzle_schema (name) VALUES ($1)", [extra]);
    const before = await history();
    const existing = await indexes();
    expect(indexNames).toHaveLength(40);
    expect(existing.length).toBeLessThan(indexNames.length);

    for (const [type, file] of [["instance_identity", identity], ["subscription_job_schedule", schedule]]) {
      // A conflicting type makes CREATE TABLE fail inside the migration.
      await client.query(`CREATE TYPE ${type} AS ENUM ('conflict')`);
      const failure = run();
      expect(failure.status).toBe(1);
      expect(failure.stderr).toContain(file);
      expect((await history()).map(row => row.name)).not.toContain(file);
      await client.query(`DROP TYPE ${type}`);
    }
    const upgrade = run();
    expect(upgrade.status, upgrade.stderr).toBe(0);
    expect(upgrade.stderr).toContain(`[DEFERRED] ${deferred}`);
    const after = await history();
    expect(after).toEqual([...before, expect.objectContaining({ name: identity }), expect.objectContaining({ name: schedule })]);
    expect(after.map(row => row.name)).not.toContain(deferred);
    const rerun = run();
    expect(rerun.status, rerun.stderr).toBe(0);
    expect(rerun.stdout).toContain("Applied 0 new migration(s)");
    expect(await history()).toEqual(after);
    expect(await indexes()).toEqual(existing);
  } finally {
    await client.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  }
}, 120_000);
