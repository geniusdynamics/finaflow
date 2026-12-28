// ABOUTME: Checks that writes and reads stay with the owning business, including when two customers'
// ABOUTME: records share the same numbers, and that account-level actions follow account roles.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import * as s from "@db/schema";
import { appRouter } from "../router";
import { createContext } from "../context";
import { getDb } from "../queries/connection";
import { generateApiKey, getKeyPrefix, hashApiKey, hashApiKeySha256, resolveApiKey } from "../lib/api-key-auth";
import { runSubscriptionSweep } from "../lib/subscription-sweep";
import { getBill, listBills, listBillPayments, payBillForBusiness } from "../lib/integration-service";
import billsV1 from "../routes/v1/bills";
import { triggerBillPaid, triggerExpenseCreated } from "../lib/webhook-triggers";
import * as dispatcher from "../lib/webhook-dispatcher";

const stamp = Date.now().toString(36);
const today = new Date().toISOString().slice(0, 10);

type Caller = ReturnType<typeof appRouter.createCaller>;
type Tenant = {
  token: string;
  userId: number;
  accountId: string;
  accountRefId: number;
  businessId: number;
  locationId: number;
  till: number;
  expenseAccount: number;
  category: number;
};

async function insert(table: unknown, values: Record<string, unknown>): Promise<number> {
  const [row] = (await getDb().insert(table as typeof s.accounts).values(values as never).returning()) as { id: number }[];
  return row.id;
}

async function row<T = Record<string, unknown>>(table: unknown, id: number): Promise<T> {
  const t = table as typeof s.accounts;
  const [found] = await getDb().select().from(t).where(eq(t.id, id));
  return found as unknown as T;
}

async function callerFor(token: string): Promise<Caller> {
  const ctx = await createContext({
    req: new Request("http://localhost/api/trpc", { headers: { cookie: `finaflow_token=${token}` } }),
    resHeaders: new Headers(),
  } as never);
  if (!ctx.user) throw new Error("test sign-in failed");
  return appRouter.createCaller(ctx);
}

const anonymous = () =>
  appRouter.createCaller({
    req: new Request("http://localhost/api/trpc/localAuth.register"),
    resHeaders: new Headers(),
  });

const businessIds: number[] = [];
const userIds: number[] = [];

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
  const businessId = user.currentBusinessId!;
  const [location] = await getDb().select().from(s.locations).where(eq(s.locations.businessId, businessId));
  businessIds.push(businessId);
  userIds.push(user.id);
  const till = await insert(s.accounts, { businessId, locationId: location.id, name: `${name} till`, type: "cash", currentBalance: "10000.00" });
  const expenseAccount = await insert(s.accounts, {
    businessId, name: `${name} costs`, type: "bank_account", accountType: "expense", currentBalance: "0.00",
  });
  const category = await insert(s.expenseCategories, { businessId, name: `${name} category`, defaultAccountId: expenseAccount });
  return {
    token: result.token, userId: user.id, accountId: user.accountId!, accountRefId: user.accountRefId!, businessId,
    locationId: location.id, till, expenseAccount, category,
  };
}

/** A login inside an owner's account, with a role in one of its businesses. */
async function member(owner: Tenant, name: string, role: "admin" | "manager" | "viewer" | "owner") {
  const username = `${name}-${stamp}`;
  const { id } = await (await callerFor(owner.token)).users.create({ username, password: "password123", name, role });
  userIds.push(id);
  const login = await anonymous().localAuth.login({ accountId: owner.accountId, username, password: "password123" });
  return { id, token: login.token, username };
}

/** The next record of each named table gets this number, so different kinds of record can share it. */
async function nextNumber(tables: string[], value: number) {
  for (const table of tables) {
    await getDb().execute(sql`SELECT setval(pg_get_serial_sequence(${table}, 'id'), ${value}, false)`);
  }
}

let serial = 1_000_000 + Math.floor(Math.random() * 500_000_000);
const freshNumber = () => (serial += 100);

const billFor = async (t: Tenant, description = "Stock") =>
  (await (await callerFor(t.token)).bills.create({
    locationId: t.locationId, description, amount: "40.00", issueDate: today, dueDate: today, categoryId: t.category,
  })).id;

const expenseFor = async (t: Tenant) =>
  (await (await callerFor(t.token)).expenses.create({
    locationId: t.locationId, categoryId: t.category, amount: "25.00", description: "Fuel", expenseDate: today,
    paymentMethod: "cash", accountId: t.till,
  })).id;

/** The ledger rows and balances of one business, to show they did not move. */
async function books(t: Tenant) {
  const own = await getDb().select({ id: s.accounts.id, balance: s.accounts.currentBalance }).from(s.accounts)
    .where(eq(s.accounts.businessId, t.businessId)).orderBy(asc(s.accounts.id));
  const rows = await getDb().select().from(s.ledgerEntries)
    .where(inArray(s.ledgerEntries.accountId, own.map((a) => a.id))).orderBy(asc(s.ledgerEntries.id));
  return { balances: own, rows };
}

const balance = async (id: number) => Number((await row<typeof s.accounts.$inferSelect>(s.accounts, id)).currentBalance);

/** Live ledger rows one record raised, by the label bill rows carry. */
async function liveRows(t: Tenant, id: number) {
  const { rows } = await books(t);
  return rows.filter((entry) => entry.transactionId === id && entry.deletedAt === null);
}

let a: Tenant;
let b: Tenant;
let partner: Tenant;

beforeAll(async () => {
  a = await register("ownershipfirst");
  b = await register("ownershipsecond");
  partner = await register("ownershippartner", "partner");
}, 120_000);

afterAll(async () => {
  const db = getDb();
  if (businessIds.length === 0) return;
  const locIds = (await db.select({ id: s.locations.id }).from(s.locations).where(inArray(s.locations.businessId, businessIds))).map((r) => r.id);
  const accountIds = (await db.select({ id: s.accounts.id }).from(s.accounts).where(inArray(s.accounts.businessId, businessIds))).map((r) => r.id);
  const billIds = db.select({ id: s.bills.id }).from(s.bills).where(inArray(s.bills.locationId, locIds));
  const periodIds = (await db.select({ id: s.payrollPeriods.id }).from(s.payrollPeriods).where(inArray(s.payrollPeriods.locationId, locIds))).map((r) => r.id);
  const employeeIds = (await db.select({ id: s.employees.id }).from(s.employees).where(inArray(s.employees.locationId, locIds))).map((r) => r.id);
  const steps: Array<() => Promise<unknown>> = [
    () => db.delete(s.payrollPayments).where(inArray(s.payrollPayments.periodId, periodIds)),
    () => db.delete(s.payrollEntries).where(inArray(s.payrollEntries.periodId, periodIds)),
    () => db.delete(s.payrollAdvances).where(inArray(s.payrollAdvances.employeeId, employeeIds)),
    () => db.delete(s.payrollPeriods).where(inArray(s.payrollPeriods.locationId, locIds)),
    () => db.delete(s.employees).where(inArray(s.employees.locationId, locIds)),
    () => db.delete(s.billPayments).where(inArray(s.billPayments.billId, billIds)),
    () => db.delete(s.billItems).where(inArray(s.billItems.billId, billIds)),
    () => db.delete(s.subscriptionPayments).where(inArray(s.subscriptionPayments.businessId, businessIds)),
    () => db.delete(s.subscriptions).where(inArray(s.subscriptions.businessId, businessIds)),
    () => db.delete(s.expenses).where(inArray(s.expenses.locationId, locIds)),
    () => db.delete(s.bills).where(inArray(s.bills.locationId, locIds)),
    () => db.delete(s.ledgerEntries).where(inArray(s.ledgerEntries.accountId, accountIds)),
    () => db.delete(s.notifications).where(inArray(s.notifications.userId, userIds)),
    () => db.delete(s.apiKeys).where(inArray(s.apiKeys.businessId, businessIds)),
    () => db.delete(s.businessDocuments).where(inArray(s.businessDocuments.businessId, businessIds)),
    () => db.delete(s.businessLogos).where(inArray(s.businessLogos.businessId, businessIds)),
  ];
  for (const step of steps) {
    try { await step(); } catch { /* leftovers only affect this file's own stamped rows */ }
  }
});

describe("payroll advances", () => {
  async function payroll(t: Tenant, advance: string) {
    const employeeId = await insert(s.employees, {
      locationId: t.locationId, fullName: "Worker", phone: "1", salaryType: "monthly", basicSalary: "20000.00",
      employmentDate: "2020-01-01",
    });
    const periodId = await insert(s.payrollPeriods, {
      locationId: t.locationId, periodName: "Run", startDate: today, endDate: today, paymentDate: today,
    });
    const advanceId = await insert(s.payrollAdvances, {
      employeeId, amount: advance, balanceRemaining: advance, requestDate: new Date(), status: "approved",
    });
    return { employeeId, periodId, advanceId };
  }

  it("are recovered only from the employee's own advances", async () => {
    const other = await payroll(b, "5000.00");
    const untouched = await row(s.payrollAdvances, other.advanceId);
    const own = await payroll(a, "100.00");
    const owner = await callerFor(a.token);

    const { entryId } = await owner.payroll.addEmployeeToPeriod({ periodId: own.periodId, employeeId: own.employeeId });
    const deducted = async () => (await row<typeof s.payrollEntries.$inferSelect>(s.payrollEntries, entryId)).advancesDeducted;
    expect(await deducted()).toBe("100.00");
    expect(await row(s.payrollAdvances, other.advanceId)).toEqual(untouched);

    // A separate, pending entry has not recovered any advances yet.
    const pending = await payroll(a, "70.00");
    const pendingId = await insert(s.payrollEntries, {
      periodId: pending.periodId, employeeId: pending.employeeId, basicPay: "20000.00", netPay: "20000.00",
    });
    await owner.payroll.setEntryDaysWorked({ periodId: pending.periodId, employeeId: pending.employeeId, daysWorked: 20 });
    expect(await row(s.payrollEntries, pendingId)).toMatchObject({ advancesDeducted: "70.00" });
    await owner.payroll.processPayroll({ periodId: pending.periodId });
    expect(await row(s.payrollEntries, pendingId)).toMatchObject({ advancesDeducted: "70.00" });
    expect(await row(s.payrollAdvances, other.advanceId)).toEqual(untouched);
  });

  it("reversing a payment keeps other bills' payments with a like reference", async () => {
    const own = await payroll(a, "1.00");
    const owner = await callerFor(a.token);
    const { entryId } = await owner.payroll.addEmployeeToPeriod({ periodId: own.periodId, employeeId: own.employeeId });
    await owner.payroll.processPayroll({ periodId: own.periodId });
    const paid = await owner.payroll.recordPayments({ periodId: own.periodId, accountId: a.till, payments: [{ entryId, amount: "10.00" }] });
    const paymentId = paid.payments[0].paymentId;

    const theirBill = await billFor(b);
    const theirs = await insert(s.billPayments, {
      billId: theirBill, paymentMethod: "cash", amount: "1.00", paymentDate: today, enteredBy: b.userId,
      reference: `PAY-${paymentId}`,
    });
    await owner.payroll.reversePayment({ paymentId, reason: "wrong amount" });

    expect(await row(s.billPayments, theirs)).toMatchObject({ deletedAt: null });
    const period = await row<typeof s.payrollPeriods.$inferSelect>(s.payrollPeriods, own.periodId);
    const ownPayments = await getDb().select().from(s.billPayments)
      .where(eq(s.billPayments.billId, period.generatedBillId!));
    expect(ownPayments.map((payment) => payment.deletedAt === null)).toEqual([false]);
  });
});

describe("ledger rows of records that share a number", () => {
  it("keeps both records unchanged when earlier postings are ambiguous", async () => {
    const owner = await callerFor(a.token);
    const id = freshNumber();
    await nextNumber(["bills", "expenses"], id);
    expect(await billFor(a)).toBe(id);
    expect(await expenseFor(a)).toBe(id);
    const ids = (await liveRows(a, id)).map((entry) => entry.id);
    await getDb().update(s.ledgerEntries).set({ description: null, refNo: null }).where(inArray(s.ledgerEntries.id, ids));
    const snapshot = async () => [await books(a), await row(s.bills, id), await row(s.expenses, id)];
    const before = await snapshot();
    for (const router of [owner.bills, owner.expenses]) {
      await expect(router.reverse({ id, reason: "Review" })).rejects.toThrow(/cannot distinguish/i);
      await expect(router.delete({ id })).rejects.toThrow(/cannot distinguish/i);
    }
    expect(await snapshot()).toEqual(before);
  });

  it("stay with their own business when an expense is reversed or deleted", async () => {
    const number = freshNumber();
    await nextNumber(["bills", "expenses"], number);
    expect(await billFor(b)).toBe(number);
    expect(await expenseFor(a)).toBe(number);
    await getDb().update(s.ledgerEntries).set({ description: null })
      .where(inArray(s.ledgerEntries.id, (await liveRows(b, number)).map((entry) => entry.id)));
    const theirs = await books(b);
    const till = await balance(a.till);

    const owner = await callerFor(a.token);
    await owner.expenses.reverse({ id: number, reason: "entered twice" });
    expect(await books(b)).toEqual(theirs);
    expect(await balance(a.till)).toBe(till + 25);
    await owner.expenses.delete({ id: number });
    expect(await books(b)).toEqual(theirs);
    expect(await liveRows(a, number)).toEqual([]);

    // The other business can then reverse and delete its bill of the same number.
    const mine = await books(a);
    const other = await callerFor(b.token);
    await other.bills.reverse({ id: number, reason: "returned" });
    await other.bills.delete({ id: number });
    expect(await books(a)).toEqual(mine);
    expect(await liveRows(b, number)).toEqual([]);
  });

  it("stay with their own business when a bill is reversed or deleted", async () => {
    const number = freshNumber();
    await nextNumber(["bills", "expenses"], number);
    expect(await expenseFor(b)).toBe(number);
    expect(await billFor(a)).toBe(number);
    const theirs = await books(b);
    const costs = await balance(a.expenseAccount);

    const owner = await callerFor(a.token);
    await owner.bills.reverse({ id: number, reason: "entered twice" });
    expect(await books(b)).toEqual(theirs);
    expect(await balance(a.expenseAccount)).toBe(costs - 40);
    await owner.bills.delete({ id: number });
    expect(await books(b)).toEqual(theirs);
    expect(await liveRows(a, number)).toEqual([]);
  });

  it("do not block deleting a record that has none of its own", async () => {
    const number = freshNumber();
    await nextNumber(["bills"], number);
    expect(await billFor(b)).toBe(number);
    await insert(s.expenses, {
      id: number, locationId: a.locationId, businessId: a.businessId, categoryId: a.category, amount: "1.00",
      description: "No postings", expenseDate: new Date(), paymentMethod: "cash", enteredBy: a.userId,
    });
    const theirs = await books(b);
    const owner = await callerFor(a.token);
    await expect(owner.expenses.reverse({ id: number, reason: "none" })).rejects.toThrow();
    await owner.expenses.delete({ id: number });
    expect(await books(b)).toEqual(theirs);
  });

  it("keep a bill and an expense of one business apart", async () => {
    const owner = await callerFor(a.token);
    const number = freshNumber();
    await nextNumber(["bills", "expenses"], number);
    expect(await billFor(a)).toBe(number);
    expect(await expenseFor(a)).toBe(number);
    const costs = await balance(a.expenseAccount);
    const till = await balance(a.till);
    const rowsBefore = (await liveRows(a, number)).length;

    await owner.expenses.reverse({ id: number, reason: "expense only" });
    expect(await balance(a.expenseAccount)).toBe(costs - 25);
    expect(await balance(a.till)).toBe(till + 25);
    await owner.expenses.delete({ id: number });
    // The bill's two rows are all that is left.
    const left = await liveRows(a, number);
    expect(left.map((entry) => entry.description)).toEqual(["Bill: Stock", "Bill: Stock"]);
    expect(rowsBefore).toBe(4);

    await owner.bills.reverse({ id: number, reason: "bill only" });
    await owner.bills.delete({ id: number });
    expect(await liveRows(a, number)).toEqual([]);
    expect(await balance(a.expenseAccount)).toBe(costs - 25 - 40);
  });

  it("keep a bill apart from a payment with the same number", async () => {
    const owner = await callerFor(a.token);
    const number = freshNumber();
    await nextNumber(["bills"], number);
    expect(await billFor(a, "First")).toBe(number);
    const paidBill = await billFor(a, "Second");
    await nextNumber(["bill_payments"], number);
    const payment = await owner.bills.recordPayment({
      billId: paidBill, paymentMethod: "cash", amount: "40.00", paymentDate: today, accountId: a.till,
    });
    expect(payment.id).toBe(number);
    const paymentRows = async () => (await liveRows(a, number)).filter((entry) => !/^(Bill|Reversal): /.test(entry.description ?? ""));
    const before = await paymentRows();
    expect(before.length).toBeGreaterThan(0);

    await owner.bills.reverse({ id: number, reason: "not ours" });
    await owner.bills.delete({ id: number });
    expect(await paymentRows()).toEqual(before);
  });
});

describe("API keys", () => {
  async function key(values: Record<string, unknown>, hash: (raw: string) => Promise<string> = (raw) => hashApiKey(raw, 4)) {
    const raw = generateApiKey();
    await insert(s.apiKeys, {
      businessId: a.businessId, name: "key", keyPrefix: getKeyPrefix(raw), keyHash: await hash(raw), scopes: ["read"],
      ...values,
    });
    return raw;
  }
  const later = () => new Date(Date.now() + 86_400_000);
  const earlier = () => new Date(Date.now() - 86_400_000);

  it("work only while active, not removed and not expired", async () => {
    expect(await resolveApiKey(await key({ expiresAt: later() }))).toMatchObject({ businessId: a.businessId });
    expect(await resolveApiKey(await key({}))).toMatchObject({ businessId: a.businessId });
    expect(await resolveApiKey(await key({ expiresAt: later(), isActive: false }))).toBeNull();
    expect(await resolveApiKey(await key({ expiresAt: later(), deletedAt: new Date() }))).toBeNull();
    expect(await resolveApiKey(await key({ expiresAt: earlier() }))).toBeNull();
    expect(await resolveApiKey(await key({ expiresAt: later(), isActive: false }, hashApiKeySha256))).toBeNull();
  });
});

describe("account actions", () => {
  let sibling = 0;
  let admin: Awaited<ReturnType<typeof member>>;
  let manager: Awaited<ReturnType<typeof member>>;
  let allocationId = 0;

  const accountState = async () => ({
    account: await row(s.customerAccounts, a.accountRefId),
    business: await row(s.businesses, a.businessId),
  });

  beforeAll(async () => {
    admin = await member(a, "ownershipadmin", "admin");
    manager = await member(a, "ownershipmanager", "manager");
    sibling = (await (await callerFor(a.token)).businesses.create({ name: "Sibling", slug: `sibling-${stamp}` })).id;
    businessIds.push(sibling);
    // Creating a business also moves into it.
    await (await callerFor(a.token)).businesses.switch({ businessId: a.businessId });

    const invite = await (await callerFor(a.token)).partner.generateInvite({ businessId: a.businessId, rightsProfile: "manage" });
    allocationId = (await (await callerFor(partner.token)).partner.claimInvite({ code: invite.code })).allocationId;
    await (await callerFor(partner.token)).businesses.switch({ businessId: a.businessId });
  }, 120_000);

  it("refuses plan, trial and referral changes by anyone but the account's own owners and admins", async () => {
    const before = await accountState();
    const other = await row<typeof s.businesses.$inferSelect>(s.businesses, b.businessId);
    for (const token of [partner.token, manager.token]) {
      const c = await callerFor(token);
      await expect(c.accountSubscriptions.changePlan({ plan: "growth" })).rejects.toThrow(/owner or admin/);
      await expect(c.accountSubscriptions.extendTrial()).rejects.toThrow(/owner or admin/);
      await expect(c.accountSubscriptions.setReferredBy({ code: other.referralCode! })).rejects.toThrow(/owner or admin/);
      await expect(c.businesses.changePlan({ plan: "growth" })).rejects.toThrow(/owner or admin/);
      await expect(c.businesses.extendTrial()).rejects.toThrow(/owner or admin/);
      await expect(c.businesses.generateReferralCode({})).rejects.toThrow(/owner or admin/);
    }
    expect(await accountState()).toEqual(before);
  });

  it("lets an owner or admin of the account change its plan", async () => {
    expect((await (await callerFor(admin.token)).accountSubscriptions.changePlan({ plan: "pro" })).success).toBe(true);
    expect((await (await callerFor(a.token)).businesses.changePlan({ plan: "pro" })).success).toBe(true);
    expect((await (await callerFor(a.token)).accountSubscriptions.mySubscription())?.accountId).toBe(a.accountId);
  });

  it("refuses a login made by a partner inside a client's business", async () => {
    const c = await callerFor(partner.token);
    await expect(c.users.create({ username: `team-${stamp}`, password: "password123", name: "Team member", role: "owner" }))
      .rejects.toThrow();
    expect(await getDb().select().from(s.users).where(eq(s.users.username, `team-${stamp}`))).toEqual([]);
  });

  it("keeps membership changes to businesses the caller manages", async () => {
    const c = await callerFor(admin.token);
    await expect(c.businesses.addMember({ businessId: sibling, userId: admin.id, role: "admin" })).rejects.toThrow();
    await expect(c.businesses.removeMember({ businessId: sibling, userId: a.userId })).rejects.toThrow();
    await expect(c.businesses.addMember({ businessId: a.businessId, userId: manager.id, role: "owner" })).rejects.toThrow();
    await expect(c.businesses.removeMember({ businessId: a.businessId, userId: a.userId })).rejects.toThrow();
    const memberships = await getDb().select().from(s.userBusinesses)
      .where(and(inArray(s.userBusinesses.userId, [admin.id, a.userId, manager.id]), eq(s.userBusinesses.isActive, true)));
    expect(memberships.filter((m) => m.businessId === sibling).map((m) => m.userId)).toEqual([a.userId]);
    expect(memberships.find((m) => m.userId === manager.id)?.role).toBe("manager");
    expect(memberships.some((m) => m.userId === a.userId && m.businessId === a.businessId)).toBe(true);

    const owner = await callerFor(a.token);
    expect((await owner.businesses.addMember({ businessId: sibling, userId: manager.id, role: "manager" })).success).toBe(true);
    expect((await owner.businesses.removeMember({ businessId: sibling, userId: manager.id })).success).toBe(true);
  });

  it("checks documents and logos against the rights in that business", async () => {
    const owner = await callerFor(a.token);
    const doc = await owner.businesses.uploadDocument({ businessId: a.businessId, documentType: "licence", fileName: "l.txt", fileData: "aGk=" });
    const logo = { businessId: a.businessId, fileName: "l.png", mimeType: "image/png", fileData: "aGk=", sizeBytes: 2 };
    await owner.businesses.uploadLogo(logo);
    await (await callerFor(a.token)).partner.revoke({ allocationId });
    const invite = await owner.partner.generateInvite({ businessId: a.businessId, rightsProfile: "view_only" });
    const viewing = await register("ownershipviewer", "partner");
    await (await callerFor(viewing.token)).partner.claimInvite({ code: invite.code });

    const c = await callerFor(viewing.token);
    await expect(c.businesses.getDocumentsDetailed({ businessId: a.businessId })).rejects.toThrow();
    await expect(c.businesses.downloadDocument({ documentId: doc.id })).rejects.toThrow();
    await expect(c.businesses.getActiveLogo({ businessId: a.businessId })).rejects.toThrow();
    await expect(c.businesses.uploadLogo(logo)).rejects.toThrow();
    await expect(c.businesses.deleteLogo({ businessId: a.businessId })).rejects.toThrow();

    expect((await owner.businesses.getDocumentsDetailed({ businessId: a.businessId })).map((d) => d.id)).toContain(doc.id);
    expect((await owner.businesses.downloadDocument({ documentId: doc.id })).fileName).toBe("l.txt");
    expect(await owner.businesses.getActiveLogo({ businessId: a.businessId })).not.toBeNull();
    expect((await owner.businesses.deleteLogo({ businessId: a.businessId })).success).toBe(true);
  });
});

describe("a money account linked to another business's chart account", () => {
  /** An older account that names only its branch, linked to the second customer's chart. */
  async function wronglyLinked() {
    const theirChart = await insert(s.accounts, {
      businessId: b.businessId, name: "Their chart cash", type: "bank_account", accountType: "asset", currentBalance: "123.00",
    });
    const account = await insert(s.accounts, {
      locationId: a.locationId, name: `Linked ${freshNumber()}`, type: "cash", currentBalance: "500.00", coaId: theirChart,
    });
    return { account, theirChart };
  }
  const ownChartCash = async () => (await getDb().select().from(s.accounts)
    .where(and(eq(s.accounts.businessId, a.businessId), eq(s.accounts.systemKey, "asset:cash"), isNull(s.accounts.deletedAt))))[0];

  it("keeps every balance change out of the other business's figures", async () => {
    const { account, theirChart } = await wronglyLinked();
    const owner = await callerFor(a.token);
    const theirs = await books(b);
    await owner.accounts.create({ locationId: a.locationId, name: "Office", type: "cash" });
    const originalChart = await ownChartCash();
    const changes: Array<[() => Promise<unknown>, number]> = [
      [() => owner.accounts.adjustBalance({ id: account, newBalance: "900.00" }), 900],
      [() => owner.accounts.recordDeposit({ accountId: account, amount: "10.00", date: today }), 910],
      [() => owner.accounts.recordDrawing({ accountId: account, amount: "20.00", date: today }), 890],
      [() => owner.accounts.transfer({ fromAccountId: account, description: "move", date: today, toAccounts: [{ accountId: a.till, amount: "40.00" }] }), 850],
      [() => owner.accounts.transfer({ fromAccountId: a.till, description: "back", date: today, toAccounts: [{ accountId: account, amount: "5.00" }] }), 855],
    ];
    for (const [change, expected] of changes) {
      await change();
      expect(await balance(account)).toBe(expected);
      expect(await balance(theirChart)).toBe(123);
      expect(await ownChartCash()).toEqual(originalChart);
    }
    await owner.accounts.update({ id: account, accountType: "asset", isActive: true });
    expect(await ownChartCash()).toEqual(originalChart);
    expect(await row(s.accounts, account)).toMatchObject({ coaId: theirChart, currentBalance: "855.00" });
    expect(await books(b)).toEqual(theirs);
  });

  it("maintains a valid chart link on an older branch account", async () => {
    const chart = await insert(s.accounts, {
      businessId: a.businessId, name: "Branch chart", type: "bank_account", accountType: "asset",
    });
    const account = await insert(s.accounts, {
      locationId: a.locationId, name: "Branch bank", type: "bank_account", coaId: chart,
    });
    await (await callerFor(a.token)).accounts.adjustBalance({ id: account, newBalance: "81.00" });
    expect(await balance(chart)).toBe(81);
  });

  it("does not link a new account through such a link", async () => {
    const owner = await callerFor(a.token);
    const { theirChart } = await wronglyLinked();
    await owner.accounts.create({ locationId: a.locationId, name: "Primer", type: "cash" });
    const system = await ownChartCash();
    await getDb().update(s.accounts).set({ coaId: theirChart }).where(eq(s.accounts.id, system.id));
    const theirs = await books(b);

    const { id } = await owner.accounts.create({ locationId: a.locationId, name: "Fresh", type: "cash", openingBalance: "77.00" });
    expect(await books(b)).toEqual(theirs);
    expect(await row(s.accounts, id)).toMatchObject({ coaId: system.id });
    expect(await balance(system.id)).toBe(Number(system.currentBalance));
    await getDb().update(s.accounts).set({ coaId: null }).where(eq(s.accounts.id, system.id));
  });
});

describe("shared categories", () => {
  it("post into the business's own accounts", async () => {
    // A category with no business whose default account is another customer's.
    const shared = await insert(s.expenseCategories, { businessId: null, name: `Common ${stamp}`, defaultAccountId: b.expenseAccount });
    const theirs = await books(b);
    const owner = await callerFor(a.token);
    const bill = await owner.bills.create({
      locationId: a.locationId, description: "Shared", amount: "3.00", issueDate: today, dueDate: today, categoryId: shared,
    });
    const expense = await owner.expenses.create({
      locationId: a.locationId, categoryId: shared, amount: "4.00", description: "x", expenseDate: today,
      paymentMethod: "cash", accountId: a.till,
    });
    for (const postingMode of ["expense", "bill"] as const) {
      const { id } = await owner.subscriptions.create({
        name: `Shared ${postingMode}`, amount: "5.00", cycleUnit: "month", startDate: today, nextDueDate: today,
        categoryId: shared, postingMode, locationId: a.locationId,
      });
      await owner.subscriptions.recordPayment({ subscriptionId: id, paymentMethod: "cash", accountId: a.till });
    }
    expect(await books(b)).toEqual(theirs);
    expect((await liveRows(a, bill.id)).length).toBeGreaterThan(0);
    expect((await liveRows(a, expense.id)).length).toBeGreaterThanOrEqual(2);
  });
});

describe("item suggestions", () => {
  it("leave out payroll lines", async () => {
    const owner = await callerFor(a.token);
    const employeeId = await insert(s.employees, {
      locationId: a.locationId, fullName: `Payee ${stamp}`, phone: "1", salaryType: "monthly", basicSalary: "100.00",
      employmentDate: "2020-01-01",
    });
    const periodId = await insert(s.payrollPeriods, {
      locationId: a.locationId, periodName: "Suggest", startDate: today, endDate: today, paymentDate: today,
    });
    await owner.payroll.addEmployeeToPeriod({ periodId, employeeId });
    const { billId } = await owner.payroll.processPayroll({ periodId });
    expect(await owner.bills.searchMasterItems({ query: `Payee ${stamp}` })).toEqual([]);
    expect(await owner.bills.getMasterItem({ name: `Payee ${stamp}` })).toBeNull();

    const ordinary = await billFor(a);
    const raw = generateApiKey();
    const id = await insert(s.apiKeys, {
      businessId: a.businessId, name: "Purchases", keyPrefix: getKeyPrefix(raw), keyHash: await hashApiKey(raw, 4),
      scopes: ["bills:read"],
    });
    const integration = appRouter.createCaller({
      req: new Request("http://localhost"), resHeaders: new Headers(),
      apiKey: { id, businessId: a.businessId, scopes: ["bills:read"] },
    });
    const headers = { authorization: `Bearer ${raw}` };
    const dispatch = vi.spyOn(dispatcher, "dispatchWebhook").mockResolvedValue(undefined);
    try {
      for (const businessId of [a.businessId, null]) {
        await getDb().update(s.bills).set({ businessId }).where(eq(s.bills.id, billId!));
        const response = await billsV1.request("/?limit=100", { headers });
        expect(response.status).toBe(200);
        const { data } = await response.json() as { data: { id: number }[] };
        for (const rows of [data, await listBills(a.businessId), (await integration.integrationFinabill.listBills()).data]) {
          const ids = rows.map((bill) => bill.id);
          expect(ids).toContain(ordinary);
          expect(ids).not.toContain(billId);
        }
        expect((await billsV1.request(`/${billId}`, { headers })).status).toBe(404);
        expect(await getBill(a.businessId, billId!)).toBeNull();
        expect(await listBillPayments(a.businessId, billId!)).toBeNull();
        await expect(payBillForBusiness(a.businessId, {
          billId: billId!, amount: "1.00", paymentDate: today, paymentMethod: "cash", categoryId: a.category,
        })).rejects.toThrow("Bill not found");
        await triggerBillPaid(a.businessId, { billId: billId!, amount: "1.00", paymentId: 1 });
        await triggerExpenseCreated(a.businessId, { billId, amount: "1.00", accountId: a.till, expenseId: 1 });
        expect(dispatch).not.toHaveBeenCalled();
      }
      await triggerBillPaid(a.businessId, { billId: ordinary, amount: "1.00", paymentId: 2 });
      expect(dispatch).toHaveBeenCalledOnce();
    } finally {
      dispatch.mockRestore();
    }
  });
});

describe("references to other businesses", () => {
  it("refuses another business's category on a budget", async () => {
    const owner = await callerFor(a.token);
    const budget = { locationIds: [a.locationId], fiscalYearStart: 2026, period: "monthly" };
    await expect(owner.budgets.create({ ...budget, lines: [{ categoryId: b.category, amount: "1.00" }] })).rejects.toThrow();
    const { planId } = await owner.budgets.create({ ...budget, lines: [{ categoryId: a.category, amount: "1.00" }] });
    const [bucket] = await getDb().select().from(s.budgetPlanBuckets).where(eq(s.budgetPlanBuckets.planId, planId));
    await expect(owner.budgets.updateLines({ planId, bucketId: bucket.id, lines: [{ categoryId: b.category, amount: "1.00" }] }))
      .rejects.toThrow();
    const lines = await getDb().select().from(s.budgetBucketLines).where(eq(s.budgetBucketLines.bucketId, bucket.id));
    expect(lines.map((line) => line.categoryId)).toEqual([a.category]);
  });

  it("stops subscription reminders for a creator who left", async () => {
    const left = await register("ownershipleft");
    const id = await insert(s.subscriptions, {
      businessId: a.businessId, locationId: null, name: `Reminder ${stamp}`, amount: "9.00", cycleUnit: "month",
      startDate: today, nextDueDate: today, postingMode: "none", createdBy: left.userId,
    });
    await runSubscriptionSweep(getDb());
    const sent = await getDb().select().from(s.notifications)
      .where(and(eq(s.notifications.entityType, "subscription"), eq(s.notifications.entityId, id), isNull(s.notifications.archivedAt)));
    expect(sent.map((n) => n.userId)).toContain(a.userId);
    expect(sent.map((n) => n.userId)).not.toContain(left.userId);
  });

  it("does not sign a person into a business they do not belong to", async () => {
    const owner = await register("ownershipgone");
    const second = (await (await callerFor(owner.token)).businesses.create({ name: "Second", slug: `gone-${stamp}` })).id;
    businessIds.push(second);
    const person = await member(owner, "ownershipsecondonly", "manager");
    await getDb().update(s.userBusinesses).set({ businessId: second }).where(eq(s.userBusinesses.userId, person.id));
    await getDb().update(s.users).set({ currentBusinessId: second }).where(eq(s.users.id, person.id));
    await getDb().update(s.businesses).set({ deletedAt: new Date() }).where(eq(s.businesses.id, second));

    const login = await anonymous().localAuth.login({ accountId: owner.accountId, username: person.username, password: "password123" });
    expect(login.user.currentBusiness).toBeNull();
  });

  it("gives a referrer only what the client list shows", async () => {
    await getDb().update(s.businesses).set({ partnerId: partner.userId, kraPin: "PIN", phone: "0700", address: "Street" })
      .where(eq(s.businesses.id, b.businessId));
    const clients = await (await callerFor(partner.token)).partner.clients();
    const client = clients.find((c) => c.id === b.businessId)!;
    expect(client.name).toBe("ownershipsecond business");
    expect(Object.keys(client).sort()).toEqual(["accountId", "createdAt", "id", "isActive", "isDemo", "name", "plan", "revSharePercent"]);
  });
});
