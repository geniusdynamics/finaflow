import { eq } from "drizzle-orm";
import { instanceIdentity, subscriptionJobSchedule as jobs } from "@db/schema";
import type { getDb } from "../queries/connection";
import { TRIAL_JOB_INTERVAL_MS } from "./subscriptions";
import { SUBSCRIPTION_SWEEP_INTERVAL_MS as day } from "./subscription-sweep";

type Job = "trial" | "sweep";
type Options = {
  db: ReturnType<typeof getDb>;
  sweepUtc?: string;
  trial: () => Promise<void>;
  sweep: () => Promise<void>;
  onError: (job: Job, error: unknown) => void;
};

const retryMs = 60_000;

export async function startSubscriptionJobs(options: Options) {
  const { db, sweepUtc } = options;
  if (sweepUtc !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(sweepUtc)) {
    throw new Error("SUBSCRIPTION_SWEEP_UTC must be HH:mm in UTC");
  }

  const started = Date.now();
  const cadence = { trial: "5m", sweep: sweepUtc ?? "startup" };
  function next(job: Job, now: number) {
    if (job === "trial") return now + TRIAL_JOB_INTERVAL_MS;
    if (!sweepUtc) return now + day;
    const [hour, minute] = sweepUtc.split(":").map(Number);
    const today = new Date(now).setUTCHours(hour, minute, 0, 0);
    return today > now ? today : today + day;
  }

  // Complete both migrations' startup invariants before arming any timers
  // or allowing the standalone server to listen.
  await db.transaction(async tx => {
    const identities = await tx.select().from(instanceIdentity);
    if (identities.length !== 1 || !identities[0].singleton || !identities[0].installationId) {
      throw new Error("Missing or invalid installation identity (migration 0039)");
    }
    for (const job of ["trial", "sweep"] as const) {
      const schedule = cadence[job];
      const nextDue = new Date(schedule === "startup" ? started : next(job, started));
      await tx.insert(jobs).values({ job, schedule, nextDue }).onConflictDoNothing();
      const [row] = await tx.select().from(jobs).where(eq(jobs.job, job)).for("update");
      if (!row || !Number.isFinite(row.nextDue.getTime())) throw new Error(`Invalid ${job} schedule`);
      if (row.schedule !== schedule) {
        await tx.update(jobs).set({ schedule, nextDue, retrying: false }).where(eq(jobs.job, job));
      }
    }
  });

  let stopped = false;
  function schedule(job: Job) {
    const expected = cadence[job];
    const legacy = expected === "startup";
    let timer: NodeJS.Timeout | undefined;
    let pending: Promise<void>;

    // The row lock spans the job, including digest delivery. Job code uses
    // its own connections. Commit backoff before another replica can retry.
    async function tick(initial: boolean) {
      let wake: number;
      try {
        wake = await db.transaction(async tx => {
          const [row] = await tx.select().from(jobs).where(eq(jobs.job, job))
            .for("update");
          const now = Date.now();
          if (!row) throw new Error(`Missing ${job} schedule`);
          if (row.schedule !== expected) return now + retryMs;
          const due = row.nextDue.getTime();
          if (initial && !legacy) return due > now ? due : now + retryMs;
          // Unconfigured servers retain the startup sweep unless another
          // replica completed one while this process was starting.
          if (due > now && (!initial || row.retrying || due >= started + day)) return due;
          if (stopped) return now + retryMs;
          let retrying = false;
          try {
            await options[job]();
          } catch (error) {
            retrying = true;
            options.onError(job, error);
          }
          const nextDue = retrying ? Date.now() + retryMs : next(job, legacy ? Date.now() : now);
          await tx.update(jobs).set({ nextDue: new Date(nextDue), retrying }).where(eq(jobs.job, job));
          return nextDue;
        });
      } catch (error) {
        options.onError(job, error);
        wake = Date.now() + retryMs;
      }
      if (!stopped) {
        timer = setTimeout(() => {
          pending = tick(false);
          return pending;
        }, Math.max(1, wake - Date.now()));
        timer.unref();
      }
    }

    pending = tick(true);
    return {
      idle: () => pending,
      stop() {
        clearTimeout(timer);
        return pending;
      },
    };
  }

  const trial = schedule("trial");
  const sweep = schedule("sweep");
  return {
    idle: () => Promise.all([trial.idle(), sweep.idle()]),
    async stop() {
      stopped = true;
      await Promise.all([trial.stop(), sweep.stop()]);
    },
  };
}
