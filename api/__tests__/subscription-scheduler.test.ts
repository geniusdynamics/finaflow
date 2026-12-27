import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { subscriptionJobSchedule } from "@db/schema";
import { getDb } from "../queries/connection";
import { startSubscriptionJobs } from "../lib/subscription-scheduler";

const db = getDb();
const minute = 60_000;
const trial = vi.fn(async () => {});
const sweep = vi.fn(async () => {});
const onError = vi.fn();
const running = new Set<ReturnType<typeof startSubscriptionJobs>>();

async function start(sweepUtc?: string) {
  const worker = startSubscriptionJobs({ db, sweepUtc, trial, sweep, onError });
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

it("waits until tomorrow on initial setup after the UTC time and retries failures", async () => {
  vi.setSystemTime(new Date("2026-12-27T08:25:00Z"));
  await start("08:24");
  expect(sweep).not.toHaveBeenCalled();
  sweep.mockRejectedValueOnce(new Error("transient"));
  await advance(1439 * minute);
  expect(onError).toHaveBeenCalledWith("sweep", expect.any(Error));
  await advance(minute);
  expect(sweep).toHaveBeenCalledTimes(2);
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
