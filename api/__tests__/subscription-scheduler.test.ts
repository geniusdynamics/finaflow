import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { subscriptionJobSchedule } from "@db/schema";
import { getDb } from "../queries/connection";
import { startSubscriptionJobs } from "../lib/subscription-scheduler";

const db = getDb();
const minute = 60_000;
const trial = vi.fn(async () => {});
const sweep = vi.fn(async () => {});
const onError = vi.fn();
const running = new Set<Awaited<ReturnType<typeof startSubscriptionJobs>>>();

async function start(sweepUtc?: string) {
  const worker = await startSubscriptionJobs({ db, sweepUtc, trial, sweep, onError });
  running.add(worker);
  await worker.idle();
  return worker;
}

async function advance(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await Promise.all([...running].map(worker => worker.idle()));
}

beforeEach(async () => {
  await db.delete(subscriptionJobSchedule);
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date("2026-12-27T08:20:00Z"));
});

afterEach(async () => {
  await Promise.all([...running].map(worker => worker.stop()));
  running.clear();
  vi.useRealTimers();
  await db.delete(subscriptionJobSchedule);
});

it("runs once at the UTC deadline and every five minutes for trials across replicas", async () => {
  await Promise.all([start("08:24"), start("08:24")]);
  await advance(4 * minute - 1);
  expect(sweep).not.toHaveBeenCalled();
  expect(trial).not.toHaveBeenCalled();
  await advance(1);
  expect(sweep).toHaveBeenCalledTimes(1);
  await advance(minute);
  expect(trial).toHaveBeenCalledTimes(1);
  await advance(5 * minute);
  expect(trial).toHaveBeenCalledTimes(2);
  expect(sweep).toHaveBeenCalledTimes(1);
  expect(onError).not.toHaveBeenCalled();
});

it("preserves a pending deadline on restart and catches up once after downtime", async () => {
  const first = await start("08:24");
  await advance(3 * minute);
  await first.stop();
  const second = await start("08:24");
  await advance(minute);
  expect(sweep).toHaveBeenCalledTimes(1);
  await second.stop();
  vi.setSystemTime(new Date("2026-12-28T08:25:00Z"));
  const third = await start("08:24");
  expect(sweep).toHaveBeenCalledTimes(1);
  await advance(minute);
  expect(sweep).toHaveBeenCalledTimes(2);
  await third.stop();
  await start("08:24");
  await advance(minute);
  expect(sweep).toHaveBeenCalledTimes(2);
});

it("shares retry backoff between replicas and resumes the configured UTC time", async () => {
  vi.setSystemTime(new Date("2026-12-27T08:25:00Z"));
  await Promise.all([start("08:24"), start("08:24")]);
  expect(sweep).not.toHaveBeenCalled();
  sweep.mockRejectedValueOnce(new Error("transient"));
  await advance(1439 * minute);
  expect(onError).toHaveBeenCalledWith("sweep", expect.any(Error));
  expect(sweep).toHaveBeenCalledTimes(1);
  await advance(minute - 1);
  expect(sweep).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(sweep).toHaveBeenCalledTimes(2);
  const [row] = await db.select().from(subscriptionJobSchedule)
    .where(eq(subscriptionJobSchedule.job, "sweep"));
  expect(row.retrying).toBe(false);
  expect(row.nextDue.toISOString()).toBe("2026-12-29T08:24:00.000Z");
});

it("respects a failed startup sweep's retry deadline on a second replica", async () => {
  sweep.mockRejectedValueOnce(new Error("transient"));
  await Promise.all([start(), start()]);
  expect(sweep).toHaveBeenCalledTimes(1);
  await advance(minute);
  expect(sweep).toHaveBeenCalledTimes(2);
});

it.each([
  ["missing identity", false, /identity/],
  ["missing scheduler", true, /subscription_job_schedule/],
] as const)("rejects startup before any job for %s", async (_, seedIdentity, message) => {
  await db.transaction(async tx => {
    await tx.execute(sql`CREATE TEMP TABLE instance_identity (LIKE public.instance_identity) ON COMMIT DROP`);
    if (seedIdentity) {
      await tx.execute(sql`INSERT INTO pg_temp.instance_identity SELECT * FROM public.instance_identity`);
    }
    await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
    await expect(startSubscriptionJobs({
      db: tx as unknown as typeof db, trial, sweep, onError,
    })).rejects.toThrow(message);
  });
  expect(trial).not.toHaveBeenCalled();
  expect(sweep).not.toHaveBeenCalled();
});

it("preserves the default startup and daily sweep and cancels timers on shutdown", async () => {
  const worker = await start();
  expect(sweep).toHaveBeenCalledTimes(1);
  expect(trial).not.toHaveBeenCalled();
  await advance(1440 * minute);
  expect(sweep).toHaveBeenCalledTimes(2);
  await worker.stop();
  await advance(1440 * minute);
  expect(sweep).toHaveBeenCalledTimes(2);
});

it.each(["", "8:24", "24:00", "08:60"])("rejects malformed UTC time %s", async value => {
  await expect(start(value)).rejects.toThrow("SUBSCRIPTION_SWEEP_UTC");
  expect(sweep).not.toHaveBeenCalled();
});
