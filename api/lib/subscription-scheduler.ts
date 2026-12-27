import { eq } from "drizzle-orm";
import { subscriptionJobSchedule as jobs } from "@db/schema";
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

export function startSubscriptionJobs(options: Options) {
  const { db, sweepUtc } = options;
  if (sweepUtc !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(sweepUtc)) {
    throw new Error("SUBSCRIPTION_SWEEP_UTC must be HH:mm in UTC");
  }

  let stopped = false;
  function schedule(job: Job, cadence: string, next: (now: number) => number) {
    const legacy = cadence === "startup";
    const started = Date.now();
    let timer: NodeJS.Timeout | undefined;
    let pending: Promise<void>;

    // The row lock spans the job, including digest delivery. Job code uses
    // its own connections; only a successful return advances the deadline.
    async function tick(initial: boolean) {
      let wake: number;
      let retryInitial = false;
      try {
        wake = await db.transaction(async tx => {
          const first = new Date(legacy ? started : next(started));
          if (initial) {
            await tx.insert(jobs).values({ job, schedule: cadence, nextDue: first })
              .onConflictDoNothing();
          }
          const [row] = await tx.select().from(jobs).where(eq(jobs.job, job))
            .for("update");
          const now = Date.now();
          if (!row) throw new Error(`Missing ${job} schedule`);
          if (row.schedule !== cadence) {
            // Only startup adopts a new setting. Retiring replicas must
            // never undo the new schedule during a rolling deployment.
            if (!initial) return now + retryMs;
            await tx.update(jobs).set({ schedule: cadence, nextDue: first })
              .where(eq(jobs.job, job));
            row.nextDue = first;
          }
          const due = row.nextDue.getTime();
          if (initial && !legacy) return due > now ? due : now + retryMs;
          // Unconfigured servers retain the startup sweep unless another
          // replica completed one while this process was starting.
          if (due > now && (!initial || due >= started + day)) return due;
          if (stopped) return now + retryMs;
          await options[job]();
          const nextDue = next(legacy ? Date.now() : now);
          await tx.update(jobs).set({ nextDue: new Date(nextDue) }).where(eq(jobs.job, job));
          return nextDue;
        });
      } catch (error) {
        retryInitial = initial;
        options.onError(job, error);
        wake = Date.now() + retryMs;
      }
      if (!stopped) {
        timer = setTimeout(() => {
          pending = tick(retryInitial);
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

  const trial = schedule("trial", "5m", now => now + TRIAL_JOB_INTERVAL_MS);
  const sweep = schedule("sweep", sweepUtc ?? "startup", now => {
    if (!sweepUtc) return now + day;
    const [hour, minute] = sweepUtc.split(":").map(Number);
    const today = new Date(now).setUTCHours(hour, minute, 0, 0);
    return today > now ? today : today + day;
  });
  return {
    idle: () => Promise.all([trial.idle(), sweep.idle()]),
    async stop() {
      stopped = true;
      await Promise.all([trial.stop(), sweep.stop()]);
    },
  };
}
