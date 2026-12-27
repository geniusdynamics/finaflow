import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { PoolClient } from "pg";
import * as schema from "@db/schema";
import * as relations from "@db/relations";
import {
  businesses,
  customerAccounts,
  users,
  instanceControllers,
} from "@db/schema";
import * as connection from "../queries/connection";
import {
  generateInstanceKey,
  hashInstanceKey,
  instanceKeyPrefix,
} from "../lib/instance-auth";
import { inventoryOffers } from "../lib/controller-inventory";
import instance from "../routes/v1/instance";

let db: ReturnType<typeof connection.getDb>;
let client: PoolClient;
const keys = [generateInstanceKey(), generateInstanceKey()];
const controllerId = "inventory-fixture";
const ids = ["inventory-a", "inventory-b"];
const headers = {
  authorization: `Bearer ${keys[0]}`,
  "x-fina-controller-id": controllerId,
};
const read = (
  query = "offset=0&limit=1",
  auth: Record<string, string> = headers
) => instance.request(`/controller-inventory?${query}`, { headers: auth });
beforeAll(async () => {
  // Inventory is installation-wide. Isolate it from other suites' seed data.
  client = await connection.getPool().connect();
  for (const table of [
    "customer_accounts",
    "users",
    "businesses",
    "instance_controllers",
  ]) {
    await client.query(
      `CREATE TEMP TABLE "${table}" (LIKE public."${table}" INCLUDING ALL)`
    );
  }
  db = drizzle(client, {
    schema: { ...schema, ...relations },
  }) as unknown as ReturnType<typeof connection.getDb>;
  vi.spyOn(connection, "getDb").mockReturnValue(db);
  for (const [i, key] of keys.entries()) {
    await db.insert(instanceControllers).values({
      name: `inventory-${i}`,
      controllerId: `${controllerId}${i || ""}`,
      keyHash: await hashInstanceKey(key),
      keyPrefix: instanceKeyPrefix(key),
      scopes: [i ? "instance:manage" : "instance:read"],
    });
  }
  for (const accountId of ids) {
    const [account] = await db
      .insert(customerAccounts)
      .values({ accountId, name: accountId })
      .returning();
    await db.insert(users).values({
      accountId,
      accountRefId: account.id,
      username: accountId,
      role: "owner",
      name: "Inventory Owner",
      email: `${accountId}@example.test`,
    });
    await db.insert(businesses).values({
      accountId,
      accountRefId: account.id,
      name: "Inventory Business",
      slug: accountId,
    });
  }
});
afterAll(async () => {
  vi.restoreAllMocks();
  client?.release(true);
});
it("requires a matching controller and explicit read scope", async () => {
  expect((await read("", {})).status).toBe(401);
  expect(
    (await read("", { ...headers, "x-fina-controller-id": "other" })).status
  ).toBe(401);
  expect(
    (
      await read("", {
        authorization: `Bearer ${keys[1]}`,
        "x-fina-controller-id": `${controllerId}1`,
      })
    ).status
  ).toBe(403);
  expect((await read("limit=101")).status).toBe(400);
});
it("binds all pages to the same persisted installation and complete revision", async () => {
  const first = await read();
  expect(first.status).toBe(200);
  const { data } = await first.json();
  expect(data.installationId).toMatch(/^[a-f0-9-]{36}$/);
  expect(data.accounts).toEqual([
    {
      id: ids[0],
      planCode: "free",
      accessStatus: "active",
      owner: {
        id: expect.any(String),
        name: "Inventory Owner",
        email: "inventory-a@example.test",
      },
      businesses: [{ id: expect.any(String), name: "Inventory Business" }],
    },
  ]);
  expect(data.plans).toContainEqual({
    id: "starter:month:1:KES",
    code: "starter:month:1:KES",
    name: "Starter",
    interval: "month",
    intervalCount: 1,
    currency: "KES",
    price: "500.00",
  });
  expect(data.exclusions).toContainEqual({
    kind: "plan",
    id: "partner",
    reason: "Custom or unpriced plan",
  });
  expect(data.exclusions).toContainEqual(
    expect.objectContaining({ id: "starter:year:1:KES" })
  );
  const second = (await (await read("offset=1&limit=1")).json()).data;
  expect(second).toMatchObject({
    installationId: data.installationId,
    revision: data.revision,
    offset: 1,
    total: 2,
    plans: [],
    accounts: [{ id: ids[1] }],
  });
  expect(second.exclusions).toBeUndefined();
  await db
    .update(businesses)
    .set({ name: "Updated" })
    .where(eq(businesses.accountId, ids[1]));
  expect((await (await read()).json()).data.revision).not.toBe(data.revision);
});
it("keeps owners and the revision stable across a business switch", async () => {
  const before = (await (await read("limit=2")).json()).data;
  const [target] = await db
    .select()
    .from(businesses)
    .where(eq(businesses.accountId, ids[1]));
  const [original] = await db
    .select()
    .from(users)
    .where(eq(users.accountId, ids[0]));
  try {
    await db
      .update(users)
      .set({ currentBusinessId: target.id, accountRefId: target.accountRefId })
      .where(eq(users.id, original.id));
    const { data } = await (await read("limit=2")).json();
    expect(data.accounts).toMatchObject([
      { id: ids[0], owner: { email: "inventory-a@example.test" } },
      { id: ids[1], owner: { email: "inventory-b@example.test" } },
    ]);
    expect(data.revision).toBe(before.revision);
  } finally {
    await db
      .update(users)
      .set({
        currentBusinessId: original.currentBusinessId,
        accountRefId: original.accountRefId,
      })
      .where(eq(users.id, original.id));
  }
});
it("excludes an account whose only owner has a legacy numeric link", async () => {
  const [legacy] = await db
    .select()
    .from(users)
    .where(eq(users.accountId, ids[1]));
  try {
    await db
      .update(users)
      .set({ accountId: null })
      .where(eq(users.id, legacy.id));
    await expectExcluded();
  } finally {
    await db
      .update(users)
      .set({ accountId: legacy.accountId })
      .where(eq(users.id, legacy.id));
  }
});
it("accepts a stable business ID alone and excludes conflicting links", async () => {
  const [a, b] = await db
    .select()
    .from(customerAccounts)
    .orderBy(customerAccounts.id);
  try {
    await db
      .update(customerAccounts)
      .set({ plan: "starter", billingHoldAt: new Date() })
      .where(eq(customerAccounts.id, b.id));
    await db
      .update(businesses)
      .set({ accountRefId: null })
      .where(eq(businesses.accountId, a.accountId));
    await db
      .update(businesses)
      .set({ accountId: a.accountId })
      .where(eq(businesses.accountRefId, b.id));
    const { data } = await (await read("limit=2")).json();
    expect(data.accounts).toMatchObject([
      { id: a.accountId, businesses: [{ name: "Inventory Business" }] },
      {
        id: b.accountId,
        planCode: "starter",
        accessStatus: "suspended",
        businesses: [],
      },
    ]);
    expect(data.exclusions).toContainEqual(
      expect.objectContaining({
        kind: "business",
        reason: "Unresolved account link",
      })
    );
  } finally {
    await db
      .update(businesses)
      .set({ accountRefId: a.id })
      .where(eq(businesses.slug, a.accountId));
    await db
      .update(businesses)
      .set({ accountId: b.accountId })
      .where(eq(businesses.accountRefId, b.id));
    await db
      .update(customerAccounts)
      .set({ plan: b.plan, billingHoldAt: null })
      .where(eq(customerAccounts.id, b.id));
  }
});
async function expectExcluded() {
  const response = await read();
  expect(response.status).toBe(200);
  const { data } = await response.json();
  expect(data).toMatchObject({ total: 1, accounts: [{ id: ids[0] }] });
  expect(data.exclusions).toContainEqual({
    kind: "account",
    id: ids[1],
    reason: "No unique active owner",
  });
  expect((await (await read("offset=1")).json()).data.accounts).toEqual([]);
  return data.revision;
}
it("ignores inactive owners but excludes multiple active owners", async () => {
  const before = (await (await read()).json()).data;
  const [inactive] = await db
    .insert(users)
    .values({
      accountId: ids[1],
      username: "inventory-inactive-owner",
      name: "Inactive Owner",
      email: "inactive@example.test",
      role: "owner",
      isActive: false,
    })
    .returning();
  const unaffected = await read();
  expect(unaffected.status).toBe(200);
  expect((await unaffected.json()).data).toMatchObject({
    revision: before.revision,
    accounts: [{ id: ids[0] }],
  });
  expect(
    (await (await read("offset=1&limit=1")).json()).data.accounts[0].owner.email
  ).toBe("inventory-b@example.test");

  await db
    .update(users)
    .set({ isActive: true })
    .where(eq(users.id, inactive.id));
  expect(await expectExcluded()).not.toBe(before.revision);
  await db.delete(users).where(eq(users.id, inactive.id));
});
it("refuses ambiguous or missing owners even outside the requested page", async () => {
  await db.insert(users).values({
    accountId: ids[1],
    username: "inventory-extra",
    name: "Second",
    email: "extra@example.test",
    role: "owner",
  });
  const revision = await expectExcluded();
  await db.delete(users).where(eq(users.accountId, ids[1]));
  expect(await expectExcluded()).not.toBe(revision);
});
it("keeps explicitly priced periods distinct and refuses unsupported precision", () => {
  const monthly = {
    interval: "month",
    intervalCount: 1,
    currency: "KES",
    price: "500.00",
  } as const;
  const yearly = { ...monthly, interval: "year", price: "4950.75" } as const;
  const result = inventoryOffers({
    starter: { label: "Starter", offers: [monthly, yearly] },
  });
  expect(result.plans.map(p => [p.id, p.price])).toEqual([
    ["starter:month:1:KES", "500.00"],
    ["starter:year:1:KES", "4950.75"],
  ]);
  for (const override of [
    { price: "1.001" },
    { currency: "ZZZ" },
    { intervalCount: 1001 },
  ]) {
    expect(() =>
      inventoryOffers({
        starter: { label: "Starter", offers: [{ ...monthly, ...override }] },
      })
    ).toThrow();
  }
});
