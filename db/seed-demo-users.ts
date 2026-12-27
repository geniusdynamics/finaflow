// ABOUTME: Local command that creates the DEMO account, its business and its demo users.
// ABOUTME: Run with DEMO_USER_PASSWORD set; refuses production and only changes users of the DEMO account.
import "dotenv/config";
import { pathToFileURL } from "node:url";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { closePool, getDb } from "../api/queries/connection";
import { hashPassword } from "../api/lib/password";
import {
  accounts,
  businesses,
  customerAccounts,
  locations,
  userBusinesses,
  users,
} from "./schema";
import { seedAccountingData } from "./seed-accounting";

const DEMO_ACCOUNT = "DEMO";
type SeedTransaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

const DEMO_USERS = [
  { username: "owner", name: "Business Owner", role: "owner" },
  { username: "admin", name: "System Admin", role: "admin" },
  { username: "manager", name: "General Manager", role: "manager" },
  { username: "cashier", name: "Front Desk Cashier", role: "employee" },
  { username: "viewer", name: "View Only User", role: "viewer" },
] as const;

function readPassword(): string {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Demo seeding does not run in production");
  }
  const password = process.env.DEMO_USER_PASSWORD ?? "";
  if (password.length < 8 || password.length > 100) {
    throw new Error("Set DEMO_USER_PASSWORD to 8-100 characters");
  }
  return password;
}

async function ensureDemoAccount(db: SeedTransaction) {
  const [existing] = await db.select().from(customerAccounts)
    .where(and(eq(customerAccounts.accountId, DEMO_ACCOUNT), isNull(customerAccounts.deletedAt)));
  if (existing) return existing.id;
  const [created] = await db.insert(customerAccounts).values({
    accountId: DEMO_ACCOUNT,
    name: "Finaflow Demo Account",
    plan: "pro",
    maxBusinesses: 99,
    maxUsers: 99,
    maxTransactionsPerMonth: 999999,
    subscriptionStatus: "active",
    features: {},
    isActive: true,
  }).returning({ id: customerAccounts.id });
  return created.id;
}

async function ensureDemoBusiness(db: SeedTransaction, accountRefId: number) {
  const [existing] = await db.select().from(businesses)
    .where(and(eq(businesses.accountId, DEMO_ACCOUNT), isNull(businesses.deletedAt)));
  if (existing) {
    if (!existing.isDemo || (existing.accountRefId != null && existing.accountRefId !== accountRefId)) {
      throw new Error("Existing business does not belong to the demo environment");
    }
    await db.update(businesses)
      .set({ isDemo: true, isActive: true, accountRefId: existing.accountRefId ?? accountRefId })
      .where(eq(businesses.id, existing.id));
    return existing.id;
  }
  const [created] = await db.insert(businesses).values({
    accountId: DEMO_ACCOUNT,
    accountRefId,
    name: "Finaflow Demo Business",
    slug: "finaflow-demo",
    plan: "pro",
    maxBranches: 99,
    maxUsers: 99,
    isDemo: true,
    isActive: true,
    referralCode: "FINADEMO1",
  }).returning({ id: businesses.id });
  return created.id;
}

async function ensureDemoLocations(db: SeedTransaction, businessId: number) {
  const wanted = [
    { name: "HQ / Main Branch", slug: "hq-main" },
    { name: "Malindi Branch", slug: "malindi" },
  ];
  const existing = await db.select().from(locations)
    .where(and(eq(locations.businessId, businessId), isNull(locations.deletedAt)));
  const ids = new Map(existing.map((location) => [location.name, location.id]));
  for (const location of wanted) {
    if (ids.has(location.name)) continue;
    const [created] = await db.insert(locations)
      .values({ businessId, ...location, isActive: true })
      .returning({ id: locations.id });
    ids.set(location.name, created.id);
  }
  return { mainId: ids.get("HQ / Main Branch")!, malindiId: ids.get("Malindi Branch")! };
}

async function ensureDemoMoneyAccounts(db: SeedTransaction, businessId: number, mainId: number, malindiId: number) {
  const wanted = [
    { name: "Cash Drawer", type: "cash", locationId: mainId },
    { name: "Wallet", type: "wallet", locationId: mainId },
    { name: "Bank (KCB)", type: "bank_account", locationId: mainId },
    { name: "Cash Drawer (Malindi)", type: "cash", locationId: malindiId },
    { name: "Wallet (Malindi)", type: "wallet", locationId: malindiId },
  ] as const;
  const existing = await db.select().from(accounts)
    .where(and(inArray(accounts.locationId, [mainId, malindiId]), isNull(accounts.deletedAt)));
  const present = new Set(existing.map((account) => `${account.name}-${account.locationId}`));
  for (const account of wanted) {
    if (present.has(`${account.name}-${account.locationId}`)) continue;
    await db.insert(accounts).values({
      ...account,
      businessId,
      openingBalance: "50000.00",
      currentBalance: "50000.00",
      isActive: true,
    });
  }
}

async function ensureDemoUsers(db: SeedTransaction, accountRefId: number, businessId: number, password: string) {
  for (const demo of DEMO_USERS) {
    const passwordHash = await hashPassword(password);
    // Usernames repeat across accounts, so the account is part of the identity.
    const [existing] = await db.select({
      id: users.id, accountRefId: users.accountRefId, currentBusinessId: users.currentBusinessId,
    }).from(users)
      .where(and(eq(users.accountId, DEMO_ACCOUNT), eq(users.username, demo.username))).for("update");
    const values = {
      name: demo.name,
      role: demo.role,
      passwordHash,
      passwordChangedAt: new Date(),
      isActive: true,
      deletedAt: null,
      accountRefId,
      currentBusinessId: businessId,
    };
    let userId = existing?.id;
    if (userId) {
      const [other] = await db.select({ id: userBusinesses.id }).from(userBusinesses)
        .where(and(eq(userBusinesses.userId, userId), ne(userBusinesses.businessId, businessId))).limit(1);
      if (other || existing.accountRefId !== accountRefId ||
          (existing.currentBusinessId != null && existing.currentBusinessId !== businessId)) {
        throw new Error("Cannot seed a user with conflicting business or account links");
      }
      await db.update(users).set(values).where(and(
        eq(users.id, userId), eq(users.accountId, DEMO_ACCOUNT), eq(users.accountRefId, accountRefId),
      ));
    } else {
      const [created] = await db.insert(users)
        .values({ ...values, username: demo.username, accountId: DEMO_ACCOUNT })
        .returning({ id: users.id });
      userId = created.id;
    }

    const [membership] = await db.select({ id: userBusinesses.id }).from(userBusinesses)
      .where(and(eq(userBusinesses.userId, userId), eq(userBusinesses.businessId, businessId)));
    if (membership) {
      await db.update(userBusinesses).set({ isActive: true, role: demo.role })
        .where(eq(userBusinesses.id, membership.id));
    } else {
      await db.insert(userBusinesses).values({ userId, businessId, role: demo.role, isActive: true });
    }
  }
}

export async function seedDemoUsers(): Promise<void> {
  const password = readPassword();
  await getDb().transaction(async (tx) => {
    const accountRefId = await ensureDemoAccount(tx);
    const businessId = await ensureDemoBusiness(tx, accountRefId);
    await ensureDemoUsers(tx, accountRefId, businessId, password);
    const { mainId, malindiId } = await ensureDemoLocations(tx, businessId);
    await ensureDemoMoneyAccounts(tx, businessId, mainId, malindiId);
    await seedAccountingData(businessId, mainId, tx);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seedDemoUsers()
    .then(() => console.log(`Demo ready. Account ID: ${DEMO_ACCOUNT}, users: ${DEMO_USERS.map((u) => u.username).join(", ")}`))
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(closePool);
}
