// ABOUTME: Protects the local demo seeding command: where it may run and whose users it may change.
// ABOUTME: A same-named user in another account must come through a seed run unchanged.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { businesses, userBusinesses, users } from "@db/schema";
import { appRouter } from "../router";
import { getDb } from "../queries/connection";
import { seedDemoUsers } from "../../db/seed-demo-users";

const run = Date.now().toString(36).toUpperCase();
const root = path.resolve(import.meta.dirname, "../..");
const DEMO_PASSWORD = "local-demo-password";

function caller() {
  return appRouter.createCaller({
    req: new Request("http://localhost/api/trpc"),
    resHeaders: new Headers(),
  });
}

async function snapshot(userId: number) {
  const db = getDb();
  return {
    user: (await db.select().from(users).where(eq(users.id, userId)))[0],
    memberships: await db.select().from(userBusinesses).where(eq(userBusinesses.userId, userId)),
  };
}

function demoUsers() {
  return getDb().select().from(users).where(and(eq(users.accountId, "DEMO"), isNull(users.deletedAt)));
}

function runCommand(args: string[], env: Record<string, string>) {
  try {
    execFileSync(process.execPath, args, {
      cwd: root,
      env: { ...process.env, ...env },
      stdio: "pipe",
    });
    return { status: 0, output: "" };
  } catch (error) {
    const failure = error as { status: number; stderr: Buffer; stdout: Buffer };
    return { status: failure.status, output: `${failure.stdout}${failure.stderr}` };
  }
}

describe("demo seeding command", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("refuses to run in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DEMO_USER_PASSWORD", DEMO_PASSWORD);
    await expect(seedDemoUsers()).rejects.toThrow("production");
  });

  it("refuses to run without a password of at least 8 characters", async () => {
    vi.stubEnv("DEMO_USER_PASSWORD", "short");
    await expect(seedDemoUsers()).rejects.toThrow("DEMO_USER_PASSWORD");
    vi.stubEnv("DEMO_USER_PASSWORD", "");
    await expect(seedDemoUsers()).rejects.toThrow("DEMO_USER_PASSWORD");
  });

  it("leaves a same-named user in another account untouched", async () => {
    const outsider = await caller().localAuth.register({
      name: "Real Owner",
      username: "owner",
      email: `outsider-${run}@example.com`.toLowerCase(),
      password: "their-own-password",
      accountName: `SEEDOUT${run}`,
    });
    const before = await snapshot(outsider.user.id);
    vi.stubEnv("DEMO_USER_PASSWORD", DEMO_PASSWORD);

    await seedDemoUsers();
    await seedDemoUsers();

    expect(await snapshot(outsider.user.id)).toEqual(before);
    expect((await demoUsers()).map((user) => user.username).sort())
      .toEqual(expect.arrayContaining(["admin", "cashier", "manager", "owner", "viewer"]));
    const demo = await caller().localAuth.login({ accountId: "DEMO", username: "owner", password: DEMO_PASSWORD });
    expect(demo.user.accountId).toBe("DEMO");
    expect(demo.user.id).not.toBe(outsider.user.id);
  });

  it("runs from the command line and is refused there in production", () => {
    const command = ["--import", "tsx", "db/seed-demo-users.ts"];
    const password = { DEMO_USER_PASSWORD: DEMO_PASSWORD };

    expect(runCommand(command, { ...password, NODE_ENV: "test" }).status).toBe(0);
    const refused = runCommand(command, { ...password, NODE_ENV: "production" });
    expect(refused.status).toBe(1);
    expect(refused.output).toContain("production");
  });

  it("rolls back the whole seed if a demo user also belongs to another business", async () => {
    vi.stubEnv("DEMO_USER_PASSWORD", DEMO_PASSWORD);
    await seedDemoUsers();
    const db = getDb();
    const outsider = await caller().localAuth.register({
      name: "Other Business",
      username: `other-${run}`.toLowerCase(),
      email: `other-${run}@example.com`.toLowerCase(),
      password: "their-own-password",
      accountName: `SEEDLINK${run}`,
    });
    const viewer = (await demoUsers()).find((u) => u.username === "viewer")!;
    const [link] = await db.insert(userBusinesses).values({
      userId: viewer.id, businessId: outsider.user.currentBusinessId!, role: "viewer",
    }).returning();
    try {
      const before = await demoUsers();
      const linked = await snapshot(viewer.id);
      vi.stubEnv("DEMO_USER_PASSWORD", "changed-local-password");
      await expect(seedDemoUsers()).rejects.toThrow("conflicting business or account links");
      expect(await snapshot(viewer.id)).toEqual(linked);
      expect(await demoUsers()).toEqual(expect.arrayContaining(before));
    } finally {
      await db.delete(userBusinesses).where(eq(userBusinesses.id, link.id));
    }
  });

  it("neither seeder converts a non-demo business into sample data", async () => {
    vi.stubEnv("DEMO_USER_PASSWORD", DEMO_PASSWORD);
    await seedDemoUsers();
    const owner = (await demoUsers()).find((u) => u.username === "owner")!;
    const business = eq(businesses.id, owner.currentBusinessId!);
    await getDb().update(businesses).set({ isDemo: false }).where(business);
    try {
      await expect(seedDemoUsers()).rejects.toThrow("does not belong to the demo environment");
      const result = runCommand(["db/seed-demo.cjs"], { NODE_ENV: "test" });
      expect(result.status).toBe(1);
      expect(result.output).toContain("dedicated DEMO business");
      expect((await getDb().select().from(businesses).where(business))[0].isDemo).toBe(false);
    } finally {
      await getDb().update(businesses).set({ isDemo: true }).where(business);
    }
  });

  it("refuses the reporting data seeder in production", () => {
    const refused = runCommand(["db/seed-demo.cjs"], { NODE_ENV: "production" });
    expect(refused.status).toBe(1);
    expect(refused.output).toContain("production");
  });
});
