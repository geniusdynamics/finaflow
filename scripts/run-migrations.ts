import "dotenv/config";
import pg from "pg";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("DATABASE_URL is not set");
    process.exit(1);
  }

  const pool = new pg.Pool({ connectionString, max: 1 });

  await pool.query(`
    CREATE TABLE IF NOT EXISTS drizzle_schema (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL UNIQUE,
      applied_at TIMESTAMP DEFAULT NOW()
    )
  `);

  const appliedResult = await pool.query<{ name: string }>(
    "SELECT name FROM drizzle_schema ORDER BY id"
  );
  const applied = new Set(appliedResult.rows.map(r => r.name));
  console.log("Applied migrations:", applied.size ? [...applied] : "(none)");

  const migrationsDir = path.join(__dirname, "..", "db", "migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  let appliedCount = 0;
  for (const file of files) {
    if (applied.has(file)) {
      console.log(`  [SKIP] ${file} (already applied)`);
      continue;
    }

    // This historical file has never worked in a transaction. Index builds
    // on live financial tables require a separate maintenance window.
    if (file === "0017_steep_tarantula.sql") {
      console.warn(`  [DEFERRED] ${file}: concurrent indexes require separate maintenance; no indexes created or migration recorded.`);
      continue;
    }

    console.log(`  [APPLY] ${file}`);
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");

    // Run each file and its applied marker in one transaction.
    const statements = sql
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    try {
      await pool.query("BEGIN");
      for (const stmt of statements) {
        await pool.query(stmt);
      }
      await pool.query("INSERT INTO drizzle_schema (name) VALUES ($1)", [file]);
      await pool.query("COMMIT");
      console.log(`  [OK] ${file} applied (${statements.length} statement(s))`);
      appliedCount++;
    } catch (err) {
      await pool.query("ROLLBACK");
      // Only historical files can need duplicate-object recovery. Never
      // reinterpret a required migration failure as an applied migration.
      const duplicateObject = (error: unknown) =>
        error instanceof pg.DatabaseError && ["42710", "42P07", "42701"].includes(error.code ?? "");
      if (file >= "0039_" || !duplicateObject(err)) throw new Error(`${file}: ${err}`);
      console.log(`  [RECOVER] ${file} conflict - applying statement-by-statement`);
      for (const stmt of statements) {
        try {
          await pool.query(stmt);
        } catch (innerErr) {
          if (!duplicateObject(innerErr)) throw new Error(`${file}: ${innerErr}`);
        }
      }
      await pool.query("INSERT INTO drizzle_schema (name) VALUES ($1) ON CONFLICT (name) DO NOTHING", [file]);
      appliedCount++;
    }
  }

  await pool.end();
  console.log(`\nDone. Applied ${appliedCount} new migration(s).`);
}

main().catch((e) => {
  console.error("Fatal:", (e as Error).message);
  process.exit(1);
});
