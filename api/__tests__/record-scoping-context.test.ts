// ABOUTME: Checks record scoping for callers with no business, a removed business, no branch or an ended partner access.
// ABOUTME: Also checks that owners, branch-limited staff and active partners keep their normal access.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import * as s from "@db/schema";
import { appRouter } from "../router";
import { createContext } from "../context";
import { getDb } from "../queries/connection";

const stamp = Date.now().toString(36);
const today = new Date().toISOString().slice(0, 10);
const year = Number(today.slice(0, 4));
const SHARED_BUDGET = "777777.00";

type Caller = ReturnType<typeof appRouter.createCaller>;
type Tenant = {
  token: string;
  userId: number;
  accountId: string;
  accountRefId: number;
  businessId: number;
  locationId: number;
};

async function insert(table: unknown, values: Record<string, unknown>): Promise<number> {
  const [row] = (await getDb().insert(table as typeof s.accounts).values(values as never).returning()) as { id: number }[];
  return row.id;
}

async function row<T extends { id: number }>(table: unknown, id: number): Promise<T> {
  const t = table as typeof s.accounts;
  const [found] = await getDb().select().from(t).where(eq(t.id, id));
  return found as unknown as T;
}

async function contextFor(token: string) {
  const ctx = await createContext({
    req: new Request("http://localhost/api/trpc", { headers: { cookie: `finaflow_token=${token}` } }),
    resHeaders: new Headers(),
  } as never);
  if (!ctx.user) throw new Error("test sign-in failed");
  return ctx;
}

const callerFor = async (token: string): Promise<Caller> => appRouter.createCaller(await contextFor(token));

const anonymous = () =>
  appRouter.createCaller({
    req: new Request("http://localhost/api/trpc/localAuth.register"),
    resHeaders: new Headers(),
  });

const registered: Tenant[] = [];

async function register(name: string, userType: "standard" | "partner" = "standard"): Promise<Tenant> {
  const result = await anonymous().localAuth.register({
    name,
    username: `${name}-${stamp}`,
    email: `${name}-${stamp}@example.test`,
    password: "password123",
    accountName: `${name}${stamp}`,
    businessName: `${name} business`,
    createDemo: false,
    userType,
  });
  const user = await row<typeof s.users.$inferSelect>(s.users, result.user.id);
  const [location] = await getDb().select().from(s.locations).where(eq(s.locations.businessId, user.currentBusinessId!));
  const tenant = {
    token: result.token,
    userId: user.id,
    accountId: user.accountId!,
    accountRefId: user.accountRefId!,
    businessId: user.currentBusinessId!,
    locationId: location.id,
  };
  registered.push(tenant);
  return tenant;
}

/** A refusal or an empty list both count as nothing. */
async function nothing(call: Promise<unknown>) {
  const result = await call.then((value) => value, () => []);
  expect(result).toEqual([]);
}

let first: Tenant;
let second: Tenant;
let unassigned: Tenant;
let removed: Tenant;
let branchless: Tenant;
let partner: Tenant;
const ids: Record<string, number> = {};
let sharedCategory = 0;

/** Rows owned by the first business. */
async function seedFirst() {
  const { businessId, locationId, userId, accountRefId } = first;
  ids.method = await insert(s.paymentMethods, { businessId, accountRefId, name: "First method", code: `fm-${stamp}` });
  ids.till = await insert(s.accounts, { businessId, locationId, name: "First till", type: "cash", currentBalance: "5000.00" });
  ids.category = await insert(s.expenseCategories, { businessId, name: `First category ${stamp}` });
  ids.supplier = await insert(s.suppliers, { businessId, name: "First supplier" });
  ids.employee = await insert(s.employees, {
    locationId, fullName: "First employee", phone: "1", salaryType: "monthly", basicSalary: "100.00", employmentDate: today,
  });
  ids.period = await insert(s.payrollPeriods, { locationId, periodName: "First pay", startDate: today, endDate: today, paymentDate: today });
  ids.payEntry = await insert(s.payrollEntries, { periodId: ids.period, employeeId: ids.employee, basicPay: "100.00", netPay: "100.00" });
  ids.sale = await insert(s.dailySales, { locationId, businessId, saleDate: today, netSales: "4321.00", enteredBy: userId });
  ids.bill = await insert(s.bills, {
    locationId, businessId, supplierId: ids.supplier, description: "First bill", amount: "50.00", balanceDue: "50.00",
    issueDate: today, dueDate: today,
  });
  ids.webhook = await insert(s.webhooks, { businessId, name: "First hook", url: "https://example.test/first", events: ["journal.created"] });
  ids.delivery = await insert(s.webhookDeliveries, { webhookId: ids.webhook, event: "journal.created", status: "success" });
  ids.providerConfig = await insert(s.providerConfigs, { locationId, provider: "mpesa", accountId: ids.till });
  ids.statement = await insert(s.statementImports, {
    businessId, locationId, provider: "mpesa", sourceType: "csv", kind: "mpesa", fileName: "first.csv", fileSize: 1,
    parserId: "test", parserVersion: "1", currency: "KES", rowCount: 0, status: "imported",
  });
  ids.walletTxn = await insert(s.mobileWalletTransactions, {
    locationId, provider: "mpesa", providerTxnId: `FIRST${stamp}`, txnDate: today, txnType: "payment", direction: "out",
    amount: "25.00",
  });

  // Shared categories have no business; budgets under them belong to a branch.
  sharedCategory = await insert(s.expenseCategories, { businessId: null, name: `Shared category ${stamp}` });
  ids.plan = await insert(s.budgetPlans, { locationId, fiscalYearStart: year, period: "annual", status: "active" });
  ids.bucket = await insert(s.budgetPlanBuckets, {
    planId: ids.plan, bucketType: "annual", bucketIndex: 0, startMonth: 1, endMonth: 12, label: "Year",
  });
  await insert(s.budgetBucketLines, { bucketId: ids.bucket, categoryId: sharedCategory, amount: SHARED_BUDGET });
}

beforeAll(async () => {
  await getDb().insert(s.mobileWalletProviders).values({ code: "mpesa", name: "M-PESA", displayName: "M-PESA" } as never).onConflictDoNothing();
  first = await register("scopingfirst");
  second = await register("scopingsecond");
  unassigned = await register("scopingunassigned");
  removed = await register("scopingremoved");
  branchless = await register("scopingbranchless");
  partner = await register("scopingpartner", "partner");
  await seedFirst();

  await getDb().delete(s.userBusinesses).where(eq(s.userBusinesses.userId, unassigned.userId));
  await getDb().update(s.users).set({ currentBusinessId: null }).where(eq(s.users.id, unassigned.userId));
  await getDb().update(s.locations).set({ deletedAt: new Date() }).where(eq(s.locations.businessId, removed.businessId));
  await getDb().update(s.businesses).set({ deletedAt: new Date() }).where(eq(s.businesses.id, removed.businessId));
  await getDb().update(s.locations).set({ deletedAt: new Date() }).where(eq(s.locations.businessId, branchless.businessId));
}, 120_000);

afterAll(async () => {
  const db = getDb();
  const bizIds = registered.map((t) => t.businessId);
  const userIds = registered.map((t) => t.userId);
  if (bizIds.length === 0) return;
  const locIds = (await db.select({ id: s.locations.id }).from(s.locations).where(inArray(s.locations.businessId, bizIds))).map((r) => r.id);
  const planIds = (await db.select({ id: s.budgetPlans.id }).from(s.budgetPlans).where(inArray(s.budgetPlans.locationId, locIds))).map((r) => r.id);
  const hookIds = (await db.select({ id: s.webhooks.id }).from(s.webhooks).where(inArray(s.webhooks.businessId, bizIds))).map((r) => r.id);
  const periodIds = (await db.select({ id: s.payrollPeriods.id }).from(s.payrollPeriods).where(inArray(s.payrollPeriods.locationId, locIds))).map((r) => r.id);
  const steps: Array<() => Promise<unknown>> = [
    () => db.delete(s.budgetBucketLines).where(eq(s.budgetBucketLines.categoryId, sharedCategory)),
    () => db.delete(s.budgetPlanBuckets).where(inArray(s.budgetPlanBuckets.planId, [...planIds, ids.orphanPlan ?? 0])),
    () => db.delete(s.budgetPlans).where(inArray(s.budgetPlans.id, [...planIds, ids.orphanPlan ?? 0])),
    () => db.delete(s.subscriptions).where(inArray(s.subscriptions.businessId, bizIds)),
    () => db.delete(s.webhookDeliveries).where(inArray(s.webhookDeliveries.webhookId, hookIds)),
    () => db.delete(s.webhooks).where(inArray(s.webhooks.businessId, bizIds)),
    () => db.delete(s.providerConfigs).where(inArray(s.providerConfigs.locationId, locIds)),
    () => db.delete(s.statementImports).where(inArray(s.statementImports.businessId, bizIds)),
    () => db.delete(s.mobileWalletReconciliation).where(inArray(s.mobileWalletReconciliation.businessId, bizIds)),
    () => db.delete(s.mobileWalletTransactions).where(inArray(s.mobileWalletTransactions.locationId, locIds)),
    () => db.delete(s.payrollEntries).where(inArray(s.payrollEntries.periodId, periodIds)),
    () => db.delete(s.payrollPeriods).where(inArray(s.payrollPeriods.locationId, locIds)),
    () => db.delete(s.employees).where(inArray(s.employees.locationId, locIds)),
    () => db.delete(s.billItems).where(inArray(s.billItems.billId, db.select({ id: s.bills.id }).from(s.bills).where(inArray(s.bills.locationId, locIds)))),
    () => db.delete(s.bills).where(inArray(s.bills.locationId, locIds)),
    () => db.delete(s.expenses).where(inArray(s.expenses.locationId, locIds)),
    () => db.delete(s.dailySales).where(inArray(s.dailySales.locationId, locIds)),
    () => db.delete(s.suppliers).where(inArray(s.suppliers.businessId, bizIds)),
    () => db.delete(s.paymentMethods).where(inArray(s.paymentMethods.businessId, bizIds)),
  ];
  for (const step of steps) {
    try { await step(); } catch { /* leftovers only affect this file's own stamped rows */ }
  }
  await db.delete(s.userLocations).where(inArray(s.userLocations.userId, userIds)).catch(() => {});
});

const callers: Array<[string, () => Promise<Caller>]> = [
  ["an owner without a business", () => callerFor(unassigned.token)],
  ["an owner whose business was removed", () => callerFor(removed.token)],
];

describe.each(callers)("%s", (_name, caller) => {
  it("gets an empty method list", async () => {
    const c = await caller();
    await nothing(c.paymentMethods.list());
  });

  it("keeps payment method writes within a business", async () => {
    const c = await caller();
    const before = await row(s.paymentMethods, ids.method);
    await expect(c.paymentMethods.update({ id: ids.method, name: "Changed" })).rejects.toThrow();
    await expect(c.paymentMethods.delete({ id: ids.method })).rejects.toThrow();
    await expect(c.paymentMethods.create({ name: "Loose", code: `loose-${stamp}` })).rejects.toThrow();
    expect(await row(s.paymentMethods, ids.method)).toEqual(before);
    const loose = await getDb().select().from(s.paymentMethods).where(eq(s.paymentMethods.code, `loose-${stamp}`));
    expect(loose).toEqual([]);
  });

  it("gets an empty payroll list", async () => {
    await nothing((await caller()).payroll.periods());
  });

  it("limits the dashboard to own branches", async () => {
    const c = await caller();
    const range = { dateFrom: today, dateTo: today, locationId: first.locationId };
    await expect(c.dashboard.summary(range)).rejects.toThrow();
    await expect(c.dashboard.cashflowTrend(range)).rejects.toThrow();
    await expect(c.dashboard.dailyPayments({ date: today, locationId: first.locationId })).rejects.toThrow();
  });

  it("gets no item suggestions", async () => {
    const c = await caller();
    await nothing(c.bills.searchMasterItems({ query: "Scoped item" }));
  });
});

describe("item suggestions", () => {
  const itemName = `Scoped item ${stamp}`;

  it("stay with the business that entered them", async () => {
    const owner = await callerFor(first.token);
    await owner.bills.addItem({ billId: ids.bill, itemName, quantity: "1", unitPrice: "12.50", totalPrice: "12.50" });

    const own = await owner.bills.searchMasterItems({ query: itemName });
    expect(own.map((item) => item.name)).toEqual([itemName]);
    expect(await owner.bills.getMasterItem({ name: itemName })).toMatchObject({ name: itemName, lastUnitPrice: "12.50", usageCount: 1 });

    for (const tenant of [second, unassigned, removed, branchless]) {
      const c = await callerFor(tenant.token);
      await nothing(c.bills.searchMasterItems({ query: itemName }));
      expect(await c.bills.getMasterItem({ name: itemName }).catch(() => null)).toBeNull();
    }
  });
});

describe("an owner without branches", () => {
  it("gets an empty payroll list", async () => {
    await nothing((await callerFor(branchless.token)).payroll.periods());
  });

  it("keeps payment method writes within the business", async () => {
    const c = await callerFor(branchless.token);
    const before = await row(s.paymentMethods, ids.method);
    await c.paymentMethods.update({ id: ids.method, name: "Changed" }).catch(() => {});
    await c.paymentMethods.delete({ id: ids.method }).catch(() => {});
    expect(await row(s.paymentMethods, ids.method)).toEqual(before);
    expect((await c.paymentMethods.list()).map((m) => m.id)).not.toContain(ids.method);
  });

  it("limits the dashboard to own branches", async () => {
    const c = await callerFor(branchless.token);
    await expect(c.dashboard.summary({ dateFrom: today, dateTo: today, locationId: first.locationId })).rejects.toThrow();
  });

  it("lists statement imports for current branches only", async () => {
    const own = await insert(s.statementImports, {
      businessId: branchless.businessId, locationId: branchless.locationId, provider: "mpesa", sourceType: "csv",
      kind: "mpesa", fileName: "old.csv", fileSize: 1, parserId: "test", parserVersion: "1", currency: "KES",
      rowCount: 0, status: "imported",
    });
    const result = await (await callerFor(branchless.token)).wallet.statements.imports({});
    expect(result.items.map((item) => item.id)).not.toContain(own);
    expect(result.total).toBe(0);
  });
});

describe("subscription budgets", () => {
  it("use the business's own plans", async () => {
    const c = await callerFor(second.token);
    await c.subscriptions.create({
      name: "Shared category plan", amount: "10.00", cycleUnit: "month", startDate: today, nextDueDate: today,
      categoryId: sharedCategory, postingMode: "none",
    });
    const stats = await c.subscriptions.stats({});
    expect(stats.monthStats.map((m) => Number(m.budget ?? 0))).toEqual(stats.monthStats.map(() => 0));

    const own = await (await callerFor(first.token)).subscriptions.create({
      name: "Own category plan", amount: "10.00", cycleUnit: "month", startDate: today, nextDueDate: today,
      categoryId: sharedCategory, postingMode: "none",
    });
    expect(own.success).toBe(true);
    const ownStats = await (await callerFor(first.token)).subscriptions.stats({});
    expect(ownStats.monthStats.some((m) => Number(m.budget ?? 0) > 0)).toBe(true);
  });

  it("require a plan with a branch", async () => {
    ids.orphanPlan = await insert(s.budgetPlans, { locationId: null, fiscalYearStart: year, period: "monthly", status: "draft" });
    const bucket = await insert(s.budgetPlanBuckets, {
      planId: ids.orphanPlan, bucketType: "month", bucketIndex: 0, startMonth: 1, endMonth: 1, label: "Jan",
    });
    const c = await callerFor(second.token);
    await expect(c.subscriptions.autoProvisionBudgets({ planId: ids.orphanPlan })).rejects.toThrow();
    const lines = await getDb().select().from(s.budgetBucketLines).where(eq(s.budgetBucketLines.bucketId, bucket));
    expect(lines).toEqual([]);
  });
});

describe("transaction reset", () => {
  it("stays within the current business", async () => {
    await (await callerFor(second.token)).dashboard.resetAllTransactions();
    expect(await row(s.webhookDeliveries, ids.delivery)).toBeDefined();
    expect(await row(s.providerConfigs, ids.providerConfig)).toMatchObject({ isActive: true, deletedAt: null });
  });

  it("still clears the business's own records", async () => {
    const hook = await insert(s.webhooks, { businessId: second.businessId, name: "Own hook", url: "https://example.test/own", events: ["journal.created"] });
    const delivery = await insert(s.webhookDeliveries, { webhookId: hook, event: "journal.created", status: "success", createdAt: new Date(Date.now() - 60_000) });
    const till = await insert(s.accounts, { businessId: second.businessId, locationId: second.locationId, name: "Own till", type: "cash" });
    const config = await insert(s.providerConfigs, { locationId: second.locationId, provider: "mpesa", accountId: till });
    await (await callerFor(second.token)).dashboard.resetAllTransactions();
    expect(await row(s.webhookDeliveries, delivery)).toBeUndefined();
    expect(await row(s.providerConfigs, config)).toMatchObject({ isActive: false });
  });
});

describe("new records", () => {
  it("carry the business that owns their branch", async () => {
    const owner = await callerFor(first.token);
    await owner.payroll.processPayroll({ periodId: ids.period });
    const period = await row<typeof s.payrollPeriods.$inferSelect>(s.payrollPeriods, ids.period);
    expect(await row(s.bills, period.generatedBillId!)).toMatchObject({ businessId: first.businessId });

    const supplierBill = await owner.suppliers.createBill({
      supplierId: ids.supplier, locationId: first.locationId, description: "Supplied", amount: "1.00",
      issueDate: today, dueDate: today,
    });
    expect(await row(s.bills, supplierBill.id)).toMatchObject({ businessId: first.businessId });

    const txn = (suffix: string) => insert(s.mobileWalletTransactions, {
      locationId: first.locationId, provider: "mpesa", providerTxnId: `OWN${suffix}${stamp}`, txnDate: today,
      txnType: "payment", direction: "out", amount: "5.00",
    });
    const fromSms = await owner.mpesa.createExpenseFromTxn({
      mpesaTxnId: await txn("A"), locationId: first.locationId, categoryId: ids.category, description: "From SMS",
    });
    expect(await row(s.expenses, fromSms.expenseId)).toMatchObject({ businessId: first.businessId });
    const fromWallet = await owner.wallet.transactions.createExpenseFromTxn({
      walletTxnId: await txn("B"), locationId: first.locationId, categoryId: ids.category, description: "From wallet",
    });
    expect(await row(s.expenses, fromWallet.expenseId)).toMatchObject({ businessId: first.businessId });
  });
});

describe("normal access", () => {
  it("looks up payment methods for authorized branches", async () => {
    const owner = await callerFor(first.token);
    await owner.paymentMethods.assignToLocation({ locationId: first.locationId, paymentMethodId: ids.method });
    const branch = { locationId: first.locationId };
    expect((await owner.paymentMethods.byLocation(branch)).map((method) => method.id)).toContain(ids.method);
    await expect((await callerFor(second.token)).paymentMethods.byLocation(branch)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("lets an owner list, change and remove their own payment methods", async () => {
    const owner = await callerFor(first.token);
    const { id } = await owner.paymentMethods.create({ name: "Own method", code: `own-${stamp}` });
    expect((await owner.paymentMethods.list()).map((m) => m.id)).toEqual(expect.arrayContaining([ids.method, id]));
    await owner.paymentMethods.update({ id, name: "Renamed" });
    expect(await row(s.paymentMethods, id)).toMatchObject({ name: "Renamed", businessId: first.businessId, accountRefId: first.accountRefId });
    await owner.paymentMethods.delete({ id });
    expect((await owner.paymentMethods.list()).map((m) => m.id)).not.toContain(id);
  });

  it("lets an owner read payroll, the dashboard and statement imports", async () => {
    const owner = await callerFor(first.token);
    expect((await owner.payroll.periods()).map((p) => p.id)).toContain(ids.period);
    const summary = await owner.dashboard.summary({ dateFrom: today, dateTo: today, locationId: first.locationId });
    expect(Number(summary.totalSales)).toBe(4321);
    expect((await owner.wallet.statements.imports({})).items.map((item) => item.id)).toContain(ids.statement);
  });

  it("limits branch staff to their branch", async () => {
    const owner = await callerFor(first.token);
    const otherBranch = await insert(s.locations, { businessId: first.businessId, name: "Other branch", slug: `other-${stamp}` });
    const otherPeriod = await insert(s.payrollPeriods, {
      locationId: otherBranch, periodName: "Other pay", startDate: today, endDate: today, paymentDate: today,
    });
    await insert(s.appSettings, { businessId: first.businessId, key: "enforceLocationAssignment", value: "true" });
    const username = `staff-${stamp}`;
    await owner.users.create({ username, password: "password123", name: "Staff", role: "manager", locationIds: [first.locationId] });
    const login = await anonymous().localAuth.login({ accountId: first.accountId, username, password: "password123" });
    const staff = await callerFor(login.token);

    const periods = (await staff.payroll.periods()).map((p) => p.id);
    expect(periods).toContain(ids.period);
    expect(periods).not.toContain(otherPeriod);
    await expect(staff.dashboard.summary({ dateFrom: today, dateTo: today, locationId: otherBranch })).rejects.toThrow();

    const [user] = await getDb().select().from(s.users)
      .where(and(eq(s.users.username, username), eq(s.users.accountId, first.accountId)));
    await getDb().delete(s.userLocations).where(eq(s.userLocations.userId, user.id));
    await nothing((await callerFor(login.token)).payroll.periods());
    await getDb().delete(s.appSettings).where(eq(s.appSettings.businessId, first.businessId));
    await getDb().delete(s.userBusinesses).where(eq(s.userBusinesses.userId, user.id));
    await getDb().update(s.users).set({ deletedAt: new Date(), isActive: false }).where(eq(s.users.id, user.id));
  });
});

describe("a partner", () => {
  let allocationId = 0;

  beforeAll(async () => {
    const invite = await (await callerFor(first.token)).partner.generateInvite({ businessId: first.businessId, rightsProfile: "manage" });
    const claim = await (await callerFor(partner.token)).partner.claimInvite({ code: invite.code });
    allocationId = claim.allocationId;
    await (await callerFor(partner.token)).businesses.switch({ businessId: first.businessId });
  });

  it("with access sees the client's records", async () => {
    const c = await callerFor(partner.token);
    expect((await c.paymentMethods.list()).map((m) => m.id)).toContain(ids.method);
    expect((await c.payroll.periods()).map((p) => p.id)).toContain(ids.period);
    const summary = await c.dashboard.summary({ dateFrom: today, dateTo: today, locationId: first.locationId });
    expect(Number(summary.totalSales)).toBe(4321);
    // Allocations listed are those of the partner's own account, never the client's.
    const listed = await c.partner.listOwnerAllocations();
    expect(listed.map((a) => a.ownerBusinessId)).not.toContain(first.businessId);
  });

  describe("after access ends", () => {
    beforeAll(async () => {
      await (await callerFor(first.token)).partner.revoke({ allocationId });
    });

    it("scopes every request to the partner's own business", async () => {
      // The first request still carries the ended business; later ones fall back to the partner's own.
      for (let request = 0; request < 2; request++) {
        const c = await callerFor(partner.token);
        const methods = await c.paymentMethods.list().catch(() => []);
        expect(methods.map((m) => m.id)).not.toContain(ids.method);
        const periods = await c.payroll.periods().catch(() => []);
        expect(periods.map((p) => p.id)).not.toContain(ids.period);
        await expect(c.dashboard.summary({ dateFrom: today, dateTo: today, locationId: first.locationId })).rejects.toThrow();
        const allocations = await c.partner.listOwnerAllocations().catch(() => []);
        expect(allocations.map((a) => a.ownerBusinessId)).not.toContain(first.businessId);
        const subscription = await c.accountSubscriptions.mySubscription().catch(() => null);
        expect(subscription?.accountId).not.toBe(first.accountId);
      }
    });

    it("keeps the client's methods and plan unchanged", async () => {
      const c = await callerFor(partner.token);
      const method = await row(s.paymentMethods, ids.method);
      const account = await row(s.customerAccounts, first.accountRefId);
      const business = await row(s.businesses, first.businessId);
      await c.paymentMethods.update({ id: ids.method, name: "Changed" }).catch(() => {});
      await c.paymentMethods.delete({ id: ids.method }).catch(() => {});
      await c.accountSubscriptions.changePlan({ plan: "growth" }).catch(() => {});
      expect(await row(s.paymentMethods, ids.method)).toEqual(method);
      expect(await row(s.customerAccounts, first.accountRefId)).toEqual(account);
      expect(await row(s.businesses, first.businessId)).toEqual(business);
    });

    it("creates new businesses under their own account", async () => {
      await getDb().update(s.users).set({ accountRefId: first.accountRefId }).where(eq(s.users.id, partner.userId));
      const c = await callerFor(partner.token);
      const created = await c.businesses.create({ name: "Partner second", slug: `partner-second-${stamp}` });
      expect(await row(s.businesses, created.id)).toMatchObject({ accountId: partner.accountId, accountRefId: partner.accountRefId });
      registered.push({ ...partner, businessId: created.id });
    });
  });
});
