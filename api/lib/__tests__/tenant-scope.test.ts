// ABOUTME: Proves the shared access checks accept a caller's own records and refuse everyone else's.
// ABOUTME: Also pins the platform admin rule: the configured account and an owner or admin role.
import { beforeAll, describe, expect, it } from "vitest";
import { accounts, businesses, items, locations, userBusinesses, users } from "@db/schema";
import { getDb } from "../../queries/connection";
import { env } from "../env";
import {
  assertAccountInCurrentBusiness,
  assertBusinessMember,
  assertItemInCurrentBusiness,
  assertLocationInCurrentBusiness,
  assertUserInAccount,
  isPlatformAdmin,
  type Caller,
} from "../tenant-scope";

const run = Date.now().toString(36).toUpperCase();

async function tenant(tag: string) {
  const db = getDb();
  const accountId = `SC${tag}${run}`;
  const [business] = await db.insert(businesses).values({ accountId, name: tag, slug: accountId }).returning();
  const [user] = await db.insert(users).values({ username: accountId, accountId, role: "owner" }).returning();
  await db.insert(userBusinesses).values({ userId: user.id, businessId: business.id, role: "owner", isActive: true });
  const [location] = await db.insert(locations).values({ businessId: business.id, name: tag, slug: `loc-${accountId}` }).returning();
  const [byBusiness] = await db.insert(accounts).values({ businessId: business.id, name: tag, type: "cash" } as typeof accounts.$inferInsert).returning() as Array<{ id: number }>;
  const [byLocation] = await db.insert(accounts).values({ locationId: location.id, name: tag, type: "cash" } as typeof accounts.$inferInsert).returning() as Array<{ id: number }>;
  const [item] = await db.insert(items).values({ businessId: business.id, name: tag, itemType: "service" } as typeof items.$inferInsert).returning();
  const caller: Caller = { id: user.id, role: "owner", accountId, currentBusinessId: business.id };
  return {
    caller, businessId: business.id, locationId: location.id,
    accountIds: [byBusiness.id, byLocation.id], itemId: item.id,
  };
}

let a: Awaited<ReturnType<typeof tenant>>;
let b: Awaited<ReturnType<typeof tenant>>;

beforeAll(async () => {
  a = await tenant("a");
  b = await tenant("b");
});

const forbidden = { code: "FORBIDDEN" };

describe("tenant scope checks", () => {
  it("accepts the caller's own records", async () => {
    await expect(assertBusinessMember(a.caller, a.businessId)).resolves.toEqual({ role: "owner" });
    await expect(assertUserInAccount(a.caller, a.caller.id)).resolves.toMatchObject({ id: a.caller.id });
    await expect(assertLocationInCurrentBusiness(a.caller, a.locationId)).resolves.toBeUndefined();
    for (const id of a.accountIds) await expect(assertAccountInCurrentBusiness(a.caller, id)).resolves.toBeUndefined();
    await expect(assertItemInCurrentBusiness(a.caller, a.itemId)).resolves.toBeUndefined();
  });

  it("refuses another tenant's records", async () => {
    await expect(assertBusinessMember(a.caller, b.businessId)).rejects.toMatchObject(forbidden);
    await expect(assertUserInAccount(a.caller, b.caller.id)).rejects.toMatchObject(forbidden);
    await expect(assertLocationInCurrentBusiness(a.caller, b.locationId)).rejects.toMatchObject(forbidden);
    for (const id of b.accountIds) await expect(assertAccountInCurrentBusiness(a.caller, id)).rejects.toMatchObject(forbidden);
    await expect(assertItemInCurrentBusiness(a.caller, b.itemId)).rejects.toMatchObject(forbidden);
    const stale = { ...a.caller, currentBusinessId: b.businessId };
    await expect(assertLocationInCurrentBusiness(stale, b.locationId)).rejects.toMatchObject(forbidden);
  });

  it("requires an owner or admin of the platform account", () => {
    const previous = env.superAdminAccount;
    env.superAdminAccount = a.caller.accountId!;
    try {
      expect(isPlatformAdmin(a.caller)).toBe(true);
      expect(isPlatformAdmin({ ...a.caller, role: "viewer" })).toBe(false);
      expect(isPlatformAdmin(b.caller)).toBe(false);
    } finally {
      env.superAdminAccount = previous;
    }
  });
});
