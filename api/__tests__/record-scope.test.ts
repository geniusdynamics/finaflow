// ABOUTME: Signs in as a second customer and checks every id-taking procedure refuses the first customer's records.
// ABOUTME: Also checks that the owner, branch-limited staff and allocated partners keep their normal access.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray, or } from "drizzle-orm";
import * as s from "@db/schema";
import { appRouter } from "../router";
import { createContext } from "../context";
import { getDb } from "../queries/connection";
import { postJournalEntry } from "../lib/journal";
import { getLiabilityAccountForRecurring } from "../bills-router";
import { Hono } from "hono";
import { generateApiKey, getKeyPrefix, hashApiKey } from "../lib/api-key-auth";
import type { ApiKeyVariables } from "../lib/api-key-middleware";
import subscriptionsV1 from "../routes/v1/subscriptions";

const MARK = "FIRSTCUSTOMERONLY";
const PLATFORM = "SUPERADMIN-TEST-ACCOUNT";
const stamp = Date.now().toString(36);
const today = new Date().toISOString().slice(0, 10);

type Caller = ReturnType<typeof appRouter.createCaller>;
type Row = { id: number };
type Tenant = {
  token: string;
  userId: number;
  accountId: string;
  businessId: number;
  locationId: number;
  ids: Record<string, number>;
  caller: () => Promise<Caller>;
};

async function insert(table: unknown, values: Record<string, unknown>): Promise<number> {
  const [row] = (await getDb().insert(table as typeof s.accounts).values(values as never).returning()) as Row[];
  created.push({ table, id: row.id });
  return row.id;
}

type Registered = { token: string; userId: number; accountId: string; businessId: number; locationId: number };

/** Removes everything this file created so shared test databases stay as they were found. */
async function cleanup(tenants: Registered[]) {
  const db = getDb();
  const bizIds = tenants.map((t) => t.businessId);
  const userIds = tenants.map((t) => t.userId);
  if (bizIds.length === 0) return;
  const locIds = (await db.select({ id: s.locations.id }).from(s.locations).where(inArray(s.locations.businessId, bizIds))).map((r) => r.id);
  const acctIds = (await db.select({ id: s.accounts.id }).from(s.accounts)
    .where(or(inArray(s.accounts.businessId, bizIds), inArray(s.accounts.locationId, locIds)))).map((r) => r.id);
  const journalIds = (await db.select({ id: s.journalEntries.id }).from(s.journalEntries).where(inArray(s.journalEntries.businessId, bizIds))).map((r) => r.id);
  const empIds = (await db.select({ id: s.employees.id }).from(s.employees).where(inArray(s.employees.locationId, locIds))).map((r) => r.id);
  const expIds = (await db.select({ id: s.expenses.id }).from(s.expenses)
    .where(or(inArray(s.expenses.businessId, bizIds), inArray(s.expenses.locationId, locIds)))).map((r) => r.id);
  const saleIds = (await db.select({ id: s.dailySales.id }).from(s.dailySales).where(inArray(s.dailySales.locationId, locIds))).map((r) => r.id);
  const periodIds = (await db.select({ id: s.payrollPeriods.id }).from(s.payrollPeriods).where(inArray(s.payrollPeriods.locationId, locIds))).map((r) => r.id);
  const supplierIds = (await db.select({ id: s.suppliers.id }).from(s.suppliers).where(inArray(s.suppliers.businessId, bizIds))).map((r) => r.id);
  const itemIds = (await db.select({ id: s.items.id }).from(s.items).where(inArray(s.items.businessId, bizIds))).map((r) => r.id);
  const questionnaireIds = (await db.select({ id: s.feedbackQuestionnaires.id }).from(s.feedbackQuestionnaires).where(inArray(s.feedbackQuestionnaires.businessId, bizIds))).map((r) => r.id);
  const webhookIds = (await db.select({ id: s.webhooks.id }).from(s.webhooks).where(inArray(s.webhooks.businessId, bizIds))).map((r) => r.id);
  const planIds = (await db.select({ id: s.budgetPlans.id }).from(s.budgetPlans).where(inArray(s.budgetPlans.locationId, locIds))).map((r) => r.id);
  const bucketIds = planIds.length === 0 ? [] : (await db.select({ id: s.budgetPlanBuckets.id }).from(s.budgetPlanBuckets).where(inArray(s.budgetPlanBuckets.planId, planIds))).map((r) => r.id);
  const steps: Array<() => Promise<unknown>> = [
    () => db.delete(s.payrollPayments).where(inArray(s.payrollPayments.periodId, periodIds)),
    () => db.delete(s.payrollEntries).where(inArray(s.payrollEntries.periodId, periodIds)),
    () => db.delete(s.payrollAdvances).where(inArray(s.payrollAdvances.employeeId, empIds)),
    () => db.delete(s.payrollPeriods).where(inArray(s.payrollPeriods.locationId, locIds)),
    () => db.delete(s.payrollSettings).where(inArray(s.payrollSettings.locationId, locIds)),
    () => db.delete(s.employees).where(inArray(s.employees.locationId, locIds)),
    () => db.delete(s.subscriptionPayments).where(inArray(s.subscriptionPayments.subscriptionId, db.select({ id: s.subscriptions.id }).from(s.subscriptions).where(inArray(s.subscriptions.businessId, bizIds)))),
    () => db.delete(s.subscriptions).where(inArray(s.subscriptions.businessId, bizIds)),
    () => db.delete(s.billPayments).where(inArray(s.billPayments.billId, db.select({ id: s.bills.id }).from(s.bills).where(inArray(s.bills.businessId, bizIds)))),
    () => db.delete(s.billItems).where(inArray(s.billItems.billId, db.select({ id: s.bills.id }).from(s.bills).where(inArray(s.bills.businessId, bizIds)))),
    () => db.delete(s.bills).where(inArray(s.bills.businessId, bizIds)),
    () => db.delete(s.recurringBillTemplates).where(inArray(s.recurringBillTemplates.businessId, bizIds)),
    () => db.delete(s.debts).where(inArray(s.debts.businessId, bizIds)),
    () => db.delete(s.expenseItems).where(inArray(s.expenseItems.expenseId, expIds)),
    () => db.delete(s.expenses).where(inArray(s.expenses.id, expIds)),
    () => db.delete(s.attachments).where(inArray(s.attachments.recordId, [...expIds, ...saleIds])),
    () => db.delete(s.dailySales).where(inArray(s.dailySales.locationId, locIds)),
    () => db.delete(s.mobileWalletTransactions).where(inArray(s.mobileWalletTransactions.locationId, locIds)),
    () => db.delete(s.mobileWalletDailyLedger).where(inArray(s.mobileWalletDailyLedger.locationId, locIds)),
    () => db.delete(s.mobileWalletReconciliation).where(inArray(s.mobileWalletReconciliation.businessId, bizIds)),
    () => db.delete(s.providerConfigs).where(inArray(s.providerConfigs.locationId, locIds)),
    () => db.delete(s.alertsConfig).where(inArray(s.alertsConfig.locationId, locIds)),
    () => db.delete(s.alertsLog).where(inArray(s.alertsLog.locationId, locIds)),
    () => db.delete(s.supplierPriceHistory).where(inArray(s.supplierPriceHistory.supplierId, supplierIds)),
    () => db.delete(s.priceAlertRules).where(inArray(s.priceAlertRules.supplierId, supplierIds)),
    () => db.delete(s.feedbackResponses).where(inArray(s.feedbackResponses.questionnaireId, questionnaireIds)),
    () => db.delete(s.feedbackQuestionnaires).where(inArray(s.feedbackQuestionnaires.businessId, bizIds)),
    () => db.delete(s.notifications).where(inArray(s.notifications.userId, userIds)),
    () => db.delete(s.webhookDeliveries).where(inArray(s.webhookDeliveries.webhookId, webhookIds)),
    () => db.delete(s.webhooks).where(inArray(s.webhooks.businessId, bizIds)),
    () => db.delete(s.paymentMethods).where(inArray(s.paymentMethods.businessId, bizIds)),
    () => db.delete(s.locationPaymentMethods).where(inArray(s.locationPaymentMethods.locationId, locIds)),
    () => db.delete(s.budgetBucketLines).where(inArray(s.budgetBucketLines.bucketId, bucketIds)),
    () => db.delete(s.budgetPlanBuckets).where(inArray(s.budgetPlanBuckets.planId, planIds)),
    () => db.delete(s.budgetPlans).where(inArray(s.budgetPlans.locationId, locIds)),
    () => db.delete(s.journalLines).where(inArray(s.journalLines.journalEntryId, journalIds)),
    () => db.delete(s.ledgerEntries).where(inArray(s.ledgerEntries.accountId, acctIds)),
    () => db.delete(s.journalEntries).where(inArray(s.journalEntries.businessId, bizIds)),
    () => db.delete(s.fixedAssetDepreciation).where(inArray(s.fixedAssetDepreciation.itemId, itemIds)),
    () => db.delete(s.items).where(inArray(s.items.businessId, bizIds)),
    () => db.delete(s.expenseCategories).where(inArray(s.expenseCategories.businessId, bizIds)),
    () => db.delete(s.suppliers).where(inArray(s.suppliers.businessId, bizIds)),
    () => db.delete(s.partnerAllocations).where(inArray(s.partnerAllocations.ownerBusinessId, bizIds)),
    // Branches point at their default accounts, so unlink those first.
    () => db.update(s.locations).set({ defaultMpesaAccountId: null, defaultCashAccountId: null }).where(inArray(s.locations.businessId, bizIds)),
    () => db.update(s.accounts).set({ parentAccountId: null }).where(inArray(s.accounts.businessId, bizIds)),
    () => db.delete(s.accounts).where(or(inArray(s.accounts.businessId, bizIds), inArray(s.accounts.locationId, locIds))),
    () => db.delete(s.appSettings).where(inArray(s.appSettings.businessId, bizIds)),
    () => db.delete(s.userLocations).where(inArray(s.userLocations.userId, userIds)),
    () => db.delete(s.userBusinesses).where(inArray(s.userBusinesses.businessId, bizIds)),
    () => db.delete(s.locations).where(inArray(s.locations.businessId, bizIds)),
    () => db.delete(s.apiKeys).where(inArray(s.apiKeys.businessId, bizIds)),
    () => db.delete(s.users).where(inArray(s.users.id, userIds)),
    () => db.delete(s.businesses).where(inArray(s.businesses.id, bizIds)),
    () => db.delete(s.customerAccounts).where(inArray(s.customerAccounts.accountId, tenants.map((t) => t.accountId))),
  ];
  for (const step of steps) {
    try { await step(); } catch { /* a table may not exist in an older database */ }
  }
  created.length = 0;
}

async function callerFor(token: string): Promise<Caller> {
  const ctx = await createContext({
    req: new Request("http://localhost/api/trpc", { headers: { cookie: `finaflow_token=${token}` } }),
    resHeaders: new Headers(),
  } as never);
  if (!ctx.user) throw new Error("test sign-in failed");
  return appRouter.createCaller(ctx);
}

const registered: Registered[] = [];
const created: Array<{ table: unknown; id: number }> = [];

async function register(name: string) {
  const caller = appRouter.createCaller({
    req: new Request("http://localhost/api/trpc/localAuth.register"),
    resHeaders: new Headers(),
  });
  const result = await caller.localAuth.register({
    name,
    username: `${name}-${stamp}`,
    email: `${name}-${stamp}@example.test`,
    password: "password123",
    accountName: `${name}${stamp}`,
    businessName: `${name} business`,
    createDemo: false,
    userType: "standard",
  });
  const [user] = await getDb().select().from(s.users).where(eq(s.users.id, result.user.id));
  const businessId = user.currentBusinessId!;
  const [location] = await getDb().select().from(s.locations).where(eq(s.locations.businessId, businessId));
  const tenant = { token: result.token, userId: user.id, accountId: user.accountId!, businessId, locationId: location.id };
  registered.push(tenant);
  return tenant;
}

/** One of every record a procedure can be pointed at. Text carries `label` so leaks are visible. */
async function seed(tenant: Omit<Tenant, "ids" | "caller">, label: string): Promise<Record<string, number>> {
  const { businessId, locationId, userId } = tenant;
  const ids: Record<string, number> = {};
  const money = (name: string, extra: Record<string, unknown>) =>
    insert(s.accounts, { businessId, name: `${label} ${name}`, type: "cash", currentBalance: "5000.00", ...extra });

  ids.account = await money("till", { locationId });
  ids.account2 = await money("safe", { locationId });
  ids.shared = await money("business till", { locationId: null });
  ids.spareShared = await money("spare", { locationId: null, currentBalance: "0.00", type: "bank_account" });
  ids.coaAsset = await money("coa asset", { accountType: "asset", accountCode: `A${stamp}`.slice(0, 20), type: "bank_account" });
  ids.coaRevenue = await money("coa revenue", { accountType: "revenue", accountCode: `R${stamp}`.slice(0, 20), type: "bank_account" });
  ids.coaExpense = await money("coa expense", { accountType: "expense", accountCode: `E${stamp}`.slice(0, 20), type: "bank_account" });
  ids.coaSpare = await money("coa spare", { accountType: "asset", type: "bank_account", currentBalance: "0.00" });

  // Entry numbers are unique across the whole table but counted per business, so each tenant gets its own range.
  const numberBase = Math.floor(Math.random() * 8_000_000) + 1_000_000;
  const journal = async (offset: number) => {
    const id = await insert(s.journalEntries, {
      businessId, entryNumber: `JE-${today.slice(0, 4)}-${numberBase + offset}`, entryDate: today,
      description: `${label} journal`, createdBy: userId,
    });
    await insert(s.journalLines, { journalEntryId: id, accountId: ids.coaAsset, debit: "10.00", credit: "0.00", lineNumber: 1 });
    await insert(s.journalLines, { journalEntryId: id, accountId: ids.coaRevenue, debit: "0.00", credit: "10.00", lineNumber: 2 });
    return id;
  };
  ids.draftEntry = await journal(0);
  ids.postedEntry = await journal(1);
  await postJournalEntry(ids.postedEntry, userId);
  ids.category = await insert(s.expenseCategories, { businessId, name: `${label} category`, defaultAccountId: ids.coaExpense });
  ids.spareCategory = await insert(s.expenseCategories, { businessId, name: `${label} spare category`, defaultAccountId: ids.coaExpense });
  ids.supplier = await insert(s.suppliers, { businessId, name: `${label} supplier` });
  ids.item = await insert(s.items, { businessId, name: `${label} item`, itemType: "inventory" });
  ids.asset = await insert(s.items, {
    businessId, name: `${label} asset`, itemType: "fixed_asset", isFixedAsset: true,
    purchasePrice: "1200.00", usefulLifeMonths: 12, purchaseDate: today,
  });
  await insert(s.fixedAssetDepreciation, {
    itemId: ids.asset, periodYear: 2020, periodMonth: 1, depreciationAmount: "1.00",
    accumulatedAfter: "1.00", bookValueAfter: "1199.00", isPosted: null,
  });

  ids.expense = await insert(s.expenses, {
    locationId, businessId, categoryId: ids.category, amount: "10.00", description: `${label} expense`,
    expenseDate: new Date(), paymentMethod: "cash", enteredBy: userId, isFixedAsset: true,
  });
  ids.expenseFile = await insert(s.attachments, { recordType: "expense", recordId: ids.expense, imageData: `${label} file` });
  ids.sale = await insert(s.dailySales, { locationId, businessId, saleDate: today, enteredBy: userId });
  ids.saleFile = await insert(s.attachments, { recordType: "daily_sales", recordId: ids.sale, imageData: `${label} file` });

  const walletTxn = (suffix: string) =>
    insert(s.mobileWalletTransactions, {
      locationId, provider: "mpesa", providerTxnId: `${label.slice(0, 5)}${suffix}${stamp}`, txnDate: today,
      txnType: "topup", direction: "in", amount: "25.00", partyName: `${label} payer`,
    });
  ids.walletTxn = await walletTxn("T1");
  ids.walletTxn2 = await walletTxn("T2");
  await insert(s.mobileWalletDailyLedger, {
    locationId, provider: "mpesa", accountId: ids.account, ledgerDate: today,
    openingBalance: "1.00", closingBalance: "1.00", notes: `${label} day`,
  });

  ids.employee = await insert(s.employees, {
    locationId, fullName: `${label} employee`, phone: "1", salaryType: "monthly",
    basicSalary: "100.00", employmentDate: today,
  });
  ids.period = await insert(s.payrollPeriods, { locationId, periodName: `${label} pay`, startDate: today, endDate: today, paymentDate: today });
  ids.payEntry = await insert(s.payrollEntries, { periodId: ids.period, employeeId: ids.employee, basicPay: "100.00", netPay: "100.00" });
  ids.payment = await insert(s.payrollPayments, {
    periodId: ids.period, entryId: ids.payEntry, employeeId: ids.employee, amount: "1.00", accountId: ids.account,
  });

  ids.alert = await insert(s.alertsConfig, { locationId, accountId: ids.account, minBalance: "999999.00" });
  ids.alertLog = await insert(s.alertsLog, { type: "low_balance", title: `${label} alert`, locationId, accountId: ids.account });

  await insert(s.supplierPriceHistory, { supplierId: ids.supplier, itemName: `${label} flour`, unitPrice: "1.00", priceDate: new Date("2020-01-01") });
  await insert(s.supplierPriceHistory, { supplierId: ids.supplier, itemName: `${label} flour`, unitPrice: "9.00", priceDate: new Date("2021-01-01") });
  ids.rule = await insert(s.priceAlertRules, { supplierId: ids.supplier, itemName: `${label} flour`, expectedPrice: "1.00" });

  ids.questionnaire = await insert(s.feedbackQuestionnaires, { businessId, title: `${label} survey`, questions: "[]" });
  ids.response = await insert(s.feedbackResponses, { questionnaireId: ids.questionnaire, respondentName: `${label} guest`, answers: "{}" });
  ids.closedQuestionnaire = await insert(s.feedbackQuestionnaires, { businessId, title: `${label} closed`, questions: "[]", isActive: false });

  await insert(s.payrollSettings, { locationId, nhifRate: "1.11" });
  ids.webhook = await insert(s.webhooks, { businessId, name: `${label} hook`, url: "https://example.test/hook", events: ["journal.created"] });
  await insert(s.webhookDeliveries, { webhookId: ids.webhook, event: "journal.created", status: "success", payload: { note: label } });
  ids.notification = await insert(s.notifications, { userId, type: "system", title: `${label} notice` });
  ids.notification2 = await insert(s.notifications, { userId, type: "system", title: `${label} notice two` });

  ids.bill = await insert(s.bills, {
    locationId, businessId, supplierId: ids.supplier, categoryId: ids.category, description: `${label} bill`,
    amount: "50.00", balanceDue: "50.00", issueDate: today, dueDate: today,
  });
  ids.recurring = await insert(s.recurringBillTemplates, {
    locationId, businessId, description: `${label} rent`, amount: "5.00", frequency: "monthly", nextDueDate: new Date(),
  });
  ids.debt = await insert(s.debts, { locationId, businessId, creditorName: `${label} lender`, totalAmount: "10.00" });
  ids.subscription = await insert(s.subscriptions, {
    businessId, locationId, name: `${label} plan`, amount: "3.00", cycleUnit: "month", startDate: today,
    nextDueDate: today, postingMode: "none",
  });
  ids.method = await insert(s.paymentMethods, { businessId, name: `${label} method`, code: `m-${label.slice(0, 5)}-${stamp}` });
  await insert(s.locationPaymentMethods, { locationId, paymentMethodId: ids.method });
  await insert(s.providerConfigs, { locationId, provider: "mpesa", accountId: ids.account });
  ids.plan = await insert(s.budgetPlans, { locationId, fiscalYearStart: 2025, period: "monthly", name: `${label} budget`, status: "active" });
  return ids;
}

const watched = [
  s.locations, s.accounts, s.journalEntries, s.journalLines, s.ledgerEntries, s.items, s.fixedAssetDepreciation,
  s.expenseCategories, s.expenses, s.expenseItems, s.bills, s.billItems, s.recurringBillTemplates, s.suppliers, s.attachments,
  s.dailySales, s.mobileWalletTransactions, s.mobileWalletDailyLedger, s.mobileWalletReconciliation, s.providerConfigs,
  s.payrollPeriods, s.payrollEntries, s.payrollPayments, s.payrollAdvances, s.alertsConfig, s.alertsLog,
  s.supplierPriceHistory, s.priceAlertRules, s.feedbackQuestionnaires, s.feedbackResponses, s.payrollSettings,
  s.notifications, s.budgetPlans, s.budgetPlanBuckets, s.budgetBucketLines, s.debts, s.subscriptions,
  s.subscriptionPayments, s.paymentMethods, s.locationPaymentMethods, s.businessInquiries, s.exchangeRates,
  s.supportedCurrencies, s.partnerCommissions, s.allocationInvites, s.partnerAllocations,
];

async function snapshot(): Promise<string> {
  const rows: unknown[] = [];
  for (const table of watched) {
    const found = (await getDb().select().from(table as typeof s.accounts)) as unknown[];
    rows.push(found.map((row) => JSON.stringify(row)).sort());
  }
  return JSON.stringify(rows);
}

let a: Tenant;
let b: Tenant;

beforeAll(async () => {
  await getDb().insert(s.mobileWalletProviders).values({ code: "mpesa", name: "M-PESA", displayName: "M-PESA" } as never).onConflictDoNothing();
  const tenants: Tenant[] = [];
  for (const [name, label] of [["scopea", MARK], ["scopeb", "SECONDCUSTOMER"]]) {
    const base = await register(name);
    const ids = await seed(base, label);
    tenants.push({ ...base, ids, caller: () => callerFor(base.token) });
  }
  [a, b] = tenants;
}, 120_000);

afterAll(async () => {
  await cleanup(registered);
});

const sms = "not a real message";
const journalLines = (t: Tenant) => [
  { accountId: t.ids.coaAsset, debit: "1.00", credit: "0.00" },
  { accountId: t.ids.coaRevenue, debit: "0.00", credit: "1.00" },
];
const billBody = (locationId: number) => ({ locationId, description: "x", amount: "1.00", issueDate: today, dueDate: today });
const expenseBody = (t: Tenant) => ({
  locationId: t.locationId, categoryId: t.ids.category, amount: "1.00", description: "x",
  expenseDate: today, paymentMethod: "cash" as const,
});

type Case = [string, (c: Caller, mine: Tenant, theirs: Tenant) => Promise<unknown>];

/** Every call names at least one record of the first customer and must be refused. */
const refused: Case[] = [
  ["journal.list", (c, _m, v) => c.journal.list({ businessId: v.businessId })],
  ["journal.getById, their business", (c, _m, v) => c.journal.getById({ id: v.ids.draftEntry, businessId: v.businessId })],
  ["journal.getById, own business", (c, m, v) => c.journal.getById({ id: v.ids.draftEntry, businessId: m.businessId })],
  ["journal.create in their business", (c, _m, v) => c.journal.create({ businessId: v.businessId, entryDate: today, description: "x", lines: journalLines(v) })],
  ["journal.update, their entry", (c, m, v) => c.journal.update({ id: v.ids.draftEntry, businessId: m.businessId, description: "x" })],
  ["journal.update, their line accounts", (c, m, v) => c.journal.update({ id: m.ids.draftEntry, businessId: m.businessId, lines: journalLines(v) })],
  ["journal.post", (c, m, v) => c.journal.post({ id: v.ids.draftEntry, businessId: m.businessId })],
  ["journal.unpost", (c, m, v) => c.journal.unpost({ id: v.ids.postedEntry, businessId: m.businessId })],
  ["journal.reverse", (c, m, v) => c.journal.reverse({ id: v.ids.postedEntry, businessId: m.businessId })],
  ["journal.getBySource", (c, _m, v) => c.journal.getBySource({ businessId: v.businessId, sourceType: "manual", sourceId: 1 })],
  ["journal.listForJournalEntries", (c, _m, v) => c.journal.listForJournalEntries({ businessId: v.businessId })],

  ["chartOfAccounts.list", (c, _m, v) => c.chartOfAccounts.list({ businessId: v.businessId })],
  ["chartOfAccounts.getByType", (c, _m, v) => c.chartOfAccounts.getByType({ businessId: v.businessId, accountType: "asset" })],
  ["chartOfAccounts.create in their business", (c, _m, v) => c.chartOfAccounts.create({ businessId: v.businessId, name: "x", accountCode: "9911", accountType: "asset" })],
  ["chartOfAccounts.create at their branch", (c, m, v) => c.chartOfAccounts.create({ businessId: m.businessId, locationId: v.locationId, name: "x", accountCode: "9912", accountType: "asset" })],
  ["chartOfAccounts.create under their parent", (c, m, v) => c.chartOfAccounts.create({ businessId: m.businessId, parentAccountId: v.ids.coaAsset, name: "x", accountCode: "9913", accountType: "asset" })],
  ["chartOfAccounts.update", (c, m, v) => c.chartOfAccounts.update({ id: v.ids.coaAsset, businessId: m.businessId, name: "x" })],
  ["chartOfAccounts.update, their parent", (c, m, v) => c.chartOfAccounts.update({ id: m.ids.coaAsset, businessId: m.businessId, parentAccountId: v.ids.coaAsset })],
  ["chartOfAccounts.delete", (c, m, v) => c.chartOfAccounts.delete({ id: v.ids.coaSpare, businessId: m.businessId })],
  ["chartOfAccounts.getAccountBalance", (c, m, v) => c.chartOfAccounts.getAccountBalance({ id: v.ids.coaAsset, businessId: m.businessId })],
  ["chartOfAccounts.validateCode", (c, _m, v) => c.chartOfAccounts.validateCode({ businessId: v.businessId, accountCode: "1" })],
  ["chartOfAccounts.getNextAccountCode", (c, _m, v) => c.chartOfAccounts.getNextAccountCode({ businessId: v.businessId, accountType: "asset" })],

  ["reports.incomeStatement", (c, _m, v) => c.reports.incomeStatement({ businessId: v.businessId, startDate: today, endDate: today })],
  ["reports.balanceSheet", (c, _m, v) => c.reports.balanceSheet({ businessId: v.businessId, asOfDate: today })],
  ["reports.trialBalance", (c, _m, v) => c.reports.trialBalance({ businessId: v.businessId, asOfDate: today })],
  ["reports.assetRegister", (c, _m, v) => c.reports.assetRegister({ businessId: v.businessId })],
  ["reports.setBudget at their branch", (c, m, v) => c.reports.setBudget({ year: 2025, month: 1, categoryId: m.ids.category, amount: "1", locationId: v.locationId })],
  ["reports.setBudget, their category", (c, m, v) => c.reports.setBudget({ year: 2025, month: 1, categoryId: v.ids.category, amount: "1", locationId: m.locationId })],
  ["reports.budgets.batchSet", (c, m, v) => c.reports["budgets.batchSet"]({ budgets: [{ year: 2025, month: 1, categoryId: m.ids.category, amount: "1", locationId: v.locationId }] })],
  ["reports.getCogsTarget", (c, _m, v) => c.reports.getCogsTarget({ locationId: v.locationId })],
  ["reports.setCogsTarget", (c, _m, v) => c.reports.setCogsTarget({ locationId: v.locationId, cogsTarget: "1" })],

  ["accounts.getByLocation", (c, _m, v) => c.accounts.getByLocation({ locationId: v.locationId })],
  ["accounts.delete at their branch", (c, _m, v) => c.accounts.delete({ id: v.ids.account2 })],
  ["accounts.delete business-wide", (c, _m, v) => c.accounts.delete({ id: v.ids.spareShared })],
  ["accounts.ledger at their branch", (c, _m, v) => c.accounts.ledger({ accountId: v.ids.account })],
  ["accounts.ledger business-wide", (c, _m, v) => c.accounts.ledger({ accountId: v.ids.coaAsset })],

  ["locations.listByBusinessId", (c, _m, v) => c.locations.listByBusinessId({ businessId: v.businessId })],
  ["locations.update", (c, _m, v) => c.locations.update({ id: v.locationId, name: "x" })],
  ["locations.update, their default account", (c, m, v) => c.locations.update({ id: m.locationId, defaultCashAccountId: v.ids.account })],
  ["locations.delete", (c, _m, v) => c.locations.delete({ id: v.locationId })],

  ["mpesa.list", (c, _m, v) => c.mpesa.list({ locationId: v.locationId })],
  ["mpesa.stats", (c, _m, v) => c.mpesa.stats({ locationId: v.locationId })],
  ["mpesa.importSms", (c, _m, v) => c.mpesa.importSms({ locationId: v.locationId, smsText: sms })],
  ["mpesa.tagToSupplier", (c, m, v) => c.mpesa.tagToSupplier({ mpesaTxnId: v.ids.walletTxn, supplierId: m.ids.supplier })],
  ["mpesa.createExpenseFromTxn, their txn", (c, m, v) => c.mpesa.createExpenseFromTxn({ mpesaTxnId: v.ids.walletTxn, locationId: m.locationId, categoryId: m.ids.category, description: "x" })],
  ["mpesa.createExpenseFromTxn, their category", (c, m, v) => c.mpesa.createExpenseFromTxn({ mpesaTxnId: m.ids.walletTxn, locationId: m.locationId, categoryId: v.ids.category, description: "x" })],
  ["mpesa.linkTopupToAccount, their txn", (c, m, v) => c.mpesa.linkTopupToAccount({ mpesaTxnId: v.ids.walletTxn, sourceAccountId: m.ids.account })],
  ["mpesa.linkTopupToAccount, their source", (c, m, v) => c.mpesa.linkTopupToAccount({ mpesaTxnId: m.ids.walletTxn, sourceAccountId: v.ids.account })],
  ["mpesa.linkTopupToAccount, their destination", (c, m, v) => c.mpesa.linkTopupToAccount({ mpesaTxnId: m.ids.walletTxn, sourceAccountId: m.ids.account, destinationAccountId: v.ids.account })],

  ["wallet.providers.listForLocation", (c, _m, v) => c.wallet.providers.listForLocation({ locationId: v.locationId })],
  ["wallet.providers.setDefault", (c, m, v) => c.wallet.providers.setDefault({ locationId: m.locationId, provider: "mpesa", accountId: v.ids.account })],
  ["wallet.transactions.list", (c, _m, v) => c.wallet.transactions.list({ locationId: v.locationId })],
  ["wallet.transactions.stats", (c, _m, v) => c.wallet.transactions.stats({ locationId: v.locationId })],
  ["wallet.transactions.importSms", (c, _m, v) => c.wallet.transactions.importSms({ locationId: v.locationId, provider: "mpesa", smsText: sms })],
  ["wallet.transactions.previewSms", (c, _m, v) => c.wallet.transactions.previewSms({ locationId: v.locationId, provider: "mpesa", smsText: sms })],
  ["wallet.transactions.tagToSupplier", (c, m, v) => c.wallet.transactions.tagToSupplier({ walletTxnId: v.ids.walletTxn, supplierId: m.ids.supplier })],
  ["wallet.transactions.createExpenseFromTxn, their category", (c, m, v) => c.wallet.transactions.createExpenseFromTxn({ walletTxnId: m.ids.walletTxn, locationId: m.locationId, categoryId: v.ids.category, description: "x" })],
  ["wallet.transactions.linkTopupToAccount, their destination", (c, m, v) => c.wallet.transactions.linkTopupToAccount({ walletTxnId: m.ids.walletTxn, sourceAccountId: m.ids.account, destinationAccountId: v.ids.account })],
  ["wallet.dailyLedger.list", (c, _m, v) => c.wallet.dailyLedger.list({ locationId: v.locationId })],
  ["wallet.dailyLedger.create", (c, _m, v) => c.wallet.dailyLedger.create({ locationId: v.locationId, accountId: v.ids.account, ledgerDate: "2020-01-02", openingBalance: "1" })],
  ["wallet.reconciliation.create", (c, _m, v) => c.wallet.reconciliation.create({ locationId: v.locationId, provider: "mpesa", txnDate: today })],

  ["walletManagement.providers.configure, their branch", (c, _m, v) => c.walletManagement.providers.configure({ locationId: v.locationId, provider: "mpesa", accountId: v.ids.account2 })],
  ["walletManagement.providers.configure, their account", (c, m, v) => c.walletManagement.providers.configure({ locationId: m.locationId, provider: "mpesa", accountId: v.ids.account })],
  ["walletManagement.providers.deactivate", (c, _m, v) => c.walletManagement.providers.deactivate({ locationId: v.locationId, provider: "mpesa" })],
  ["walletManagement.providers.setDefault", (c, _m, v) => c.walletManagement.providers.setDefault({ locationId: v.locationId, provider: "mpesa", accountId: v.ids.account })],
  ["walletManagement.providers.testConnection", (c, _m, v) => c.walletManagement.providers.testConnection({ locationId: v.locationId, provider: "mpesa" })],
  ["walletManagement.rates.manualUpdate", (c) => c.walletManagement.rates.manualUpdate({ fromCurrency: "USD", toCurrency: "KES", rate: "1" })],
  ["walletManagement.rates.sync", (c) => c.walletManagement.rates.sync()],
  ["walletManagement.currencies.toggle", (c) => c.walletManagement.currencies.toggle({ code: "USD", isActive: false })],
  ["walletManagement.currencies.create", (c) => c.walletManagement.currencies.create({ code: "XTS", name: "Test", symbol: "x", decimalPlaces: 2 })],

  ["dailyLedger.list", (c, _m, v) => c.dailyLedger.list({ locationId: v.locationId })],
  ["dailyLedger.create at their branch", (c, _m, v) => c.dailyLedger.create({ locationId: v.locationId, accountId: v.ids.account, ledgerDate: today, openingBalance: "7" })],
  ["dailyLedger.create, their account", (c, m, v) => c.dailyLedger.create({ locationId: m.locationId, accountId: v.ids.account, ledgerDate: today, openingBalance: "7" })],

  ["items.list", (c, _m, v) => c.items.list({ businessId: v.businessId })],
  ["items.getById", (c, m, v) => c.items.getById({ id: v.ids.item, businessId: m.businessId })],
  ["items.create in their business", (c, _m, v) => c.items.create({ businessId: v.businessId, name: "x", itemType: "service" })],
  ["items.create at their branch", (c, m, v) => c.items.create({ businessId: m.businessId, locationId: v.locationId, name: "x", itemType: "service" })],
  ["items.create, their account", (c, m, v) => c.items.create({ businessId: m.businessId, incomeAccountId: v.ids.coaRevenue, name: "x", itemType: "service" })],
  ["items.update", (c, m, v) => c.items.update({ id: v.ids.item, businessId: m.businessId, name: "x" })],
  ["items.update, their account", (c, m, v) => c.items.update({ id: m.ids.item, businessId: m.businessId, expenseAccountId: v.ids.coaExpense })],
  ["items.delete", (c, m, v) => c.items.delete({ id: v.ids.item, businessId: m.businessId })],
  ["items.getDepreciationSchedule", (c, m, v) => c.items.getDepreciationSchedule({ id: v.ids.asset, businessId: m.businessId })],
  ["items.dispose", (c, m, v) => c.items.dispose({ id: v.ids.asset, businessId: m.businessId, disposalDate: today, disposalValue: "1" })],
  ["depreciation.calculateSchedule", (c, m, v) => c.depreciation.calculateSchedule({ id: v.ids.asset, businessId: m.businessId })],
  ["depreciation.postDepreciation", (c, m, v) => c.depreciation.postDepreciation({ id: v.ids.asset, businessId: m.businessId, year: 2025, month: 1 })],
  ["depreciation.getUpcomingDepreciation", (c, _m, v) => c.depreciation.getUpcomingDepreciation({ businessId: v.businessId })],
  ["depreciation.getDepreciationHistory", (c, _m, v) => c.depreciation.getDepreciationHistory({ businessId: v.businessId })],

  ["payroll.reversePayment", (c, _m, v) => c.payroll.reversePayment({ paymentId: v.ids.payment, reason: "x" })],
  ["payroll.requestAdvance, their period", (c, m, v) => c.payroll.requestAdvance({ employeeId: m.ids.employee, amount: "1", requestDate: today, payrollPeriodId: v.ids.period })],

  ["expenses.updateCategory", (c, _m, v) => c.expenses.updateCategory({ id: v.ids.category, name: "x" })],
  ["expenses.deleteCategory", (c, _m, v) => c.expenses.deleteCategory({ id: v.ids.spareCategory })],
  ["expenses.create, their category", (c, m, v) => c.expenses.create({ ...expenseBody(m), categoryId: v.ids.category })],
  ["expenses.create, their line category", (c, m, v) => c.expenses.create({ ...expenseBody(m), items: [{ itemName: "x", unitPrice: "1", totalPrice: "1", categoryId: v.ids.category }] })],
  ["expenses.create, their asset account", (c, m, v) => c.expenses.create({ ...expenseBody(m), isFixedAsset: true, assetAccountId: v.ids.coaAsset })],
  ["expenses.create, their bill", (c, m, v) => c.expenses.create({ ...expenseBody(m), billId: v.ids.bill })],
  ["expenses.create, their user", (c, m, v) => c.expenses.create({ ...expenseBody(m), isReimbursable: true, reimbursedTo: v.userId })],
  ["expenses.update, their category", (c, m, v) => c.expenses.update({ id: m.ids.expense, categoryId: v.ids.category })],
  ["expenses.deleteAttachment", (c, _m, v) => c.expenses.deleteAttachment({ id: v.ids.expenseFile })],
  ["expenses.deleteAttachment, their sale file", (c, _m, v) => c.expenses.deleteAttachment({ id: v.ids.saleFile })],
  ["expenses.getFixedAssets", (c, _m, v) => c.expenses.getFixedAssets({ locationId: v.locationId })],
  ["dailySales.deleteAttachment", (c, _m, v) => c.dailySales.deleteAttachment({ id: v.ids.saleFile })],

  ["alerts.createConfig at their branch", (c, _m, v) => c.alerts.createConfig({ locationId: v.locationId })],
  ["alerts.createConfig, their account", (c, _m, v) => c.alerts.createConfig({ accountId: v.ids.account })],
  ["alerts.createConfig with no target", (c) => c.alerts.createConfig({})],
  ["alerts.updateConfig", (c, _m, v) => c.alerts.updateConfig({ id: v.ids.alert, minBalance: "1" })],
  ["alerts.deleteConfig", (c, _m, v) => c.alerts.deleteConfig({ id: v.ids.alert })],
  ["alerts.markRead", (c, _m, v) => c.alerts.markRead({ id: v.ids.alertLog })],

  ["supplierPrices.history", (c, _m, v) => c.supplierPrices.history({ supplierId: v.ids.supplier })],
  ["supplierPrices.trend", (c, _m, v) => c.supplierPrices.trend({ itemName: `${MARK} flour`, supplierId: v.ids.supplier })],
  ["supplierPrices.allItems", (c, _m, v) => c.supplierPrices.allItems({ supplierId: v.ids.supplier })],
  ["supplierPrices.record, their supplier", (c, _m, v) => c.supplierPrices.record({ supplierId: v.ids.supplier, itemName: "x", unitPrice: "1", priceDate: today })],
  ["supplierPrices.record, their bill", (c, m, v) => c.supplierPrices.record({ supplierId: m.ids.supplier, billId: v.ids.bill, itemName: "x", unitPrice: "1", priceDate: today })],
  ["supplierPrices.record, their branch", (c, m, v) => c.supplierPrices.record({ supplierId: m.ids.supplier, locationId: v.locationId, itemName: "x", unitPrice: "1", priceDate: today })],
  ["supplierPrices.createRule", (c, _m, v) => c.supplierPrices.createRule({ supplierId: v.ids.supplier, itemName: "x", expectedPrice: "1" })],
  ["supplierPrices.updateRule", (c, _m, v) => c.supplierPrices.updateRule({ id: v.ids.rule, expectedPrice: "2" })],
  ["supplierPrices.deleteRule", (c, _m, v) => c.supplierPrices.deleteRule({ id: v.ids.rule })],

  ["feedback.createQuestionnaire in their business", (c, _m, v) => c.feedback.createQuestionnaire({ title: "x", questions: [], businessId: v.businessId })],
  ["feedback.updateQuestionnaire", (c, _m, v) => c.feedback.updateQuestionnaire({ id: v.ids.questionnaire, title: "x" })],
  ["feedback.deleteQuestionnaire", (c, _m, v) => c.feedback.deleteQuestionnaire({ id: v.ids.questionnaire })],
  ["feedback.responses", (c, _m, v) => c.feedback.responses({ questionnaireId: v.ids.questionnaire })],
  ["feedback.submitResponse to a closed survey", (c, _m, v) => c.feedback.submitResponse({ questionnaireId: v.ids.closedQuestionnaire, answers: {} })],

  ["payrollSettings.get", (c, _m, v) => c.payrollSettings.get({ locationId: v.locationId })],
  ["payrollSettings.update", (c, _m, v) => c.payrollSettings.update({ locationId: v.locationId, nhifRate: "9" })],
  ["payrollSettings.compute", (c, _m, v) => c.payrollSettings.compute({ locationId: v.locationId, grossPay: 1 })],

  ["integrations.listDeliveries", (c, _m, v) => c.integrations.listDeliveries({ webhookId: v.ids.webhook })],
  ["inquiry.list", (c) => c.inquiry.list()],
  ["inquiry.updateStatus", (c) => c.inquiry.updateStatus({ id: 1, status: "declined" })],

  ["notifications.markRead", (c, _m, v) => c.notifications.markRead({ id: v.ids.notification })],
  ["notifications.delete", (c, _m, v) => c.notifications.delete({ id: v.ids.notification })],

  ["bills.create, their supplier", (c, m, v) => c.bills.create({ ...billBody(m.locationId), supplierId: v.ids.supplier })],
  ["bills.create, their category", (c, m, v) => c.bills.create({ ...billBody(m.locationId), categoryId: v.ids.category })],
  ["bills.create, their liability account", (c, m, v) => c.bills.create({ ...billBody(m.locationId), categoryId: m.ids.category, liabilityAccountId: v.ids.coaSpare })],
  ["bills.recordPayment, their liability account", (c, m, v) => c.bills.recordPayment({ billId: m.ids.bill, amount: "1", paymentMethod: "cash", paymentDate: today, accountId: m.ids.account, liabilityAccountId: v.ids.coaSpare })],
  ["bills.addItem, their category", (c, m, v) => c.bills.addItem({ billId: m.ids.bill, itemName: "x", quantity: "1", unitPrice: "1", totalPrice: "1", categoryId: v.ids.category })],
  ["bills.createRecurring, their supplier", (c, m, v) => c.bills.createRecurring({ locationId: m.locationId, supplierId: v.ids.supplier, description: "x", amount: "1", frequency: "monthly", nextDueDate: today })],
  ["bills.createRecurring, their category", (c, m, v) => c.bills.createRecurring({ locationId: m.locationId, categoryId: v.ids.category, description: "x", amount: "1", frequency: "monthly", nextDueDate: today })],
  ["bills.createRecurring, their liability account", (c, m, v) => c.bills.createRecurring({ locationId: m.locationId, liabilityAccountId: v.ids.coaSpare, description: "x", amount: "1", frequency: "monthly", nextDueDate: today })],
  ["bills.updateRecurring, their liability account", (c, m, v) => c.bills.updateRecurring({ id: m.ids.recurring, liabilityAccountId: v.ids.coaSpare })],

  ["debts.create, their destination", (c, m, v) => c.debts.create({ locationId: m.locationId, creditorName: "x", totalAmount: "1", destinationAccountId: v.ids.account })],
  ["subscriptions.renew, their account", (c, m, v) => c.subscriptions.renew({ id: m.ids.subscription, record: true, accountId: v.ids.account })],
  ["subscriptions.recordPayment, their account", (c, m, v) => c.subscriptions.recordPayment({ subscriptionId: m.ids.subscription, paymentMethod: "cash", accountId: v.ids.account, allowEarly: true })],

  ["paymentMethods.assignToLocation, their method", (c, m, v) => c.paymentMethods.assignToLocation({ locationId: m.locationId, paymentMethodId: v.ids.method })],
  ["paymentMethods.assignToLocation, their account", (c, m, v) => c.paymentMethods.assignToLocation({ locationId: m.locationId, paymentMethodId: m.ids.method, linkedAccountId: v.ids.shared })],
  ["paymentMethods.updateLocationLink, their account", (c, m, v) => c.paymentMethods.updateLocationLink({ locationId: m.locationId, paymentMethodId: m.ids.method, linkedAccountId: v.ids.shared })],
  ["paymentMethods.create, their account", (c, m, v) => c.paymentMethods.create({ name: "x", code: `x-${stamp}`, locationId: m.locationId, linkedAccountId: v.ids.shared })],
];

describe("a second customer is refused the first customer's records", () => {
  it.each(refused)("%s", async (_name, call) => {
    const caller = await b.caller();
    const before = await snapshot();
    const outcome = await call(caller, b, a).then(
      (value) => ({ refused: false, detail: JSON.stringify(value) }),
      (error: { message: string; code?: string }) => ({ refused: true, detail: `${error.code}: ${error.message}` }),
    );
    expect(outcome.refused, outcome.detail).toBe(true);
    // Refused for ownership, not because the test sent a malformed request.
    expect(outcome.detail).not.toMatch(/^BAD_REQUEST: \[/);
    expect(outcome.detail).not.toMatch(/Failed query/);
    expect(await snapshot()).toBe(before);
  });
});

/** Calls with no id of the first customer: they answer, but with nothing of theirs. */
const listings: [string, (c: Caller, mine: Tenant) => Promise<unknown>][] = [
  ["accounts.list", (c) => c.accounts.list()],
  ["accounts.getByLocation", (c, m) => c.accounts.getByLocation({ locationId: m.locationId })],
  ["accounts.listForJournal", (c) => c.accounts.listForJournal()],
  ["accounts.balanceHistory", (c) => c.accounts.balanceHistory({ days: 7 })],
  ["mpesa.list", (c) => c.mpesa.list({})],
  ["mpesa.stats", (c) => c.mpesa.stats({})],
  ["wallet.transactions.list", (c) => c.wallet.transactions.list({})],
  ["wallet.transactions.stats", (c) => c.wallet.transactions.stats({})],
  ["wallet.dailyLedger.list", (c) => c.wallet.dailyLedger.list({})],
  ["dailyLedger.list", (c) => c.dailyLedger.list()],
  ["expenses.getFixedAssets", (c) => c.expenses.getFixedAssets({})],
  ["depreciation.getDepreciationHistory", (c, m) => c.depreciation.getDepreciationHistory({ businessId: m.businessId })],
  ["alerts.listConfig", (c) => c.alerts.listConfig()],
  ["alerts.checkAll", (c) => c.alerts.checkAll()],
  ["alerts.listLog", (c) => c.alerts.listLog()],
  ["supplierPrices.history", (c) => c.supplierPrices.history({})],
  ["supplierPrices.allItems", (c) => c.supplierPrices.allItems()],
  ["supplierPrices.listRules", (c) => c.supplierPrices.listRules()],
  ["supplierPrices.checkAlerts", (c) => c.supplierPrices.checkAlerts()],
  ["feedback.questionnaires", (c) => c.feedback.questionnaires()],
  ["feedback.responses", (c) => c.feedback.responses()],
  ["paymentMethods.byLocation", (c, m) => c.paymentMethods.byLocation({ locationId: m.locationId })],
];

describe("listings show only the caller's own records", () => {
  it.each(listings)("%s", async (_name, call) => {
    const text = JSON.stringify(await call(await b.caller(), b));
    expect(text).not.toContain(MARK);
  });
});

describe("account lookups outside the routers stay inside the business", () => {
  it.each(["post", "unpost"] as const)("refuses to %s a saved journal with a foreign account", async (action) => {
    const id = await insert(s.journalEntries, {
      businessId: b.businessId, entryDate: today, description: "Saved journal", isPosted: action === "unpost",
    });
    await insert(s.journalLines, { journalEntryId: id, accountId: b.ids.coaAsset, debit: "10.00", lineNumber: 1 });
    await insert(s.journalLines, { journalEntryId: id, accountId: a.ids.coaRevenue, credit: "10.00", lineNumber: 2 });
    const api = await b.caller();
    const before = await snapshot();
    await expect(api.journal[action]({ id, businessId: b.businessId }))
      .rejects.toMatchObject({ code: "FORBIDDEN", message: "Journal account unavailable" });
    expect(await snapshot()).toEqual(before);
  });

  it("never picks another business's liability account", async () => {
    const theirs = await insert(s.accounts, {
      businessId: a.businessId, name: `${MARK} rent payable`, type: "bank_account", accountType: "liability", accountCode: "2110",
    });
    expect(await getLiabilityAccountForRecurring(b.businessId, undefined, theirs, "x")).not.toBe(theirs);
    expect(await getLiabilityAccountForRecurring(b.businessId, undefined, undefined, "rent")).not.toBe(theirs);
  });

  it("does not take a cash expense from another business's till", async () => {
    // The second customer has no bank account at a branch, only the first has a business-wide one.
    const before = await getDb().select().from(s.accounts).where(eq(s.accounts.id, a.ids.spareShared));
    await (await b.caller()).expenses.create({ ...expenseBody(b), paymentMethod: "card" });
    const after = await getDb().select().from(s.accounts).where(eq(s.accounts.id, a.ids.spareShared));
    expect(after[0].currentBalance).toBe(before[0].currentBalance);
  });
});

describe("the owner keeps working with their own records", () => {
  const allowed: Case[] = [
    ["journal.list", (c, m) => c.journal.list({ businessId: m.businessId })],
    ["journal.getById", (c, m) => c.journal.getById({ id: m.ids.draftEntry, businessId: m.businessId })],
    ["journal.update", (c, m) => c.journal.update({ id: m.ids.draftEntry, businessId: m.businessId, lines: journalLines(m) })],
    ["journal.post", (c, m) => c.journal.post({ id: m.ids.draftEntry, businessId: m.businessId })],
    ["journal.unpost", (c, m) => c.journal.unpost({ id: m.ids.draftEntry, businessId: m.businessId })],
    ["journal.create", (c, m) => c.journal.create({ businessId: m.businessId, entryDate: today, description: "own", lines: journalLines(m) })],
    ["journal.listForJournalEntries", (c, m) => c.journal.listForJournalEntries({ businessId: m.businessId })],
    ["chartOfAccounts.list", (c, m) => c.chartOfAccounts.list({ businessId: m.businessId })],
    ["chartOfAccounts.update", (c, m) => c.chartOfAccounts.update({ id: m.ids.coaSpare, businessId: m.businessId, parentAccountId: m.ids.coaAsset })],
    ["chartOfAccounts.getAccountBalance", (c, m) => c.chartOfAccounts.getAccountBalance({ id: m.ids.coaAsset, businessId: m.businessId })],
    ["chartOfAccounts.delete", (c, m) => c.chartOfAccounts.delete({ id: m.ids.coaSpare, businessId: m.businessId })],
    ["reports.trialBalance", (c, m) => c.reports.trialBalance({ businessId: m.businessId, asOfDate: today })],
    ["reports.setBudget", (c, m) => c.reports.setBudget({ year: 2025, month: 2, categoryId: m.ids.category, amount: "1", locationId: m.locationId })],
    ["accounts.ledger", (c, m) => c.accounts.ledger({ accountId: m.ids.account })],
    ["accounts.ledger business-wide", (c, m) => c.accounts.ledger({ accountId: m.ids.shared })],
    ["accounts.delete business-wide", (c, m) => c.accounts.delete({ id: m.ids.spareShared })],
    ["locations.listByBusinessId", (c, m) => c.locations.listByBusinessId({ businessId: m.businessId })],
    ["locations.update", (c, m) => c.locations.update({ id: m.locationId, defaultCashAccountId: m.ids.account })],
    ["mpesa.list", (c, m) => c.mpesa.list({ locationId: m.locationId })],
    ["mpesa.linkTopupToAccount", (c, m) => c.mpesa.linkTopupToAccount({ mpesaTxnId: m.ids.walletTxn, sourceAccountId: m.ids.account, destinationAccountId: m.ids.account2 })],
    ["wallet.transactions.linkTopupToAccount", (c, m) => c.wallet.transactions.linkTopupToAccount({ walletTxnId: m.ids.walletTxn2, sourceAccountId: m.ids.shared, destinationAccountId: m.ids.account })],
    ["wallet.transactions.createExpenseFromTxn", (c, m) => c.wallet.transactions.createExpenseFromTxn({ walletTxnId: m.ids.walletTxn, locationId: m.locationId, categoryId: m.ids.category, description: "own" })],
    ["dailyLedger.create", (c, m) => c.dailyLedger.create({ locationId: m.locationId, accountId: m.ids.account, ledgerDate: today, openingBalance: "2" })],
    ["walletManagement.providers.configure", (c, m) => c.walletManagement.providers.configure({ locationId: m.locationId, provider: "mpesa", accountId: m.ids.shared })],
    ["walletManagement.providers.setDefault", (c, m) => c.walletManagement.providers.setDefault({ locationId: m.locationId, provider: "mpesa", accountId: m.ids.account })],
    ["walletManagement.providers.deactivate", (c, m) => c.walletManagement.providers.deactivate({ locationId: m.locationId, provider: "mpesa" })],
    ["items.getById", (c, m) => c.items.getById({ id: m.ids.item, businessId: m.businessId })],
    ["items.update", (c, m) => c.items.update({ id: m.ids.item, businessId: m.businessId, expenseAccountId: m.ids.coaExpense })],
    ["items.create", (c, m) => c.items.create({ businessId: m.businessId, locationId: m.locationId, incomeAccountId: m.ids.coaRevenue, name: "own", itemType: "service" })],
    ["depreciation.postDepreciation", (c, m) => c.depreciation.postDepreciation({ id: m.ids.asset, businessId: m.businessId, year: 2025, month: 3 })],
    ["items.dispose", (c, m) => c.items.dispose({ id: m.ids.asset, businessId: m.businessId, disposalDate: today, disposalValue: "1" })],
    ["payroll.requestAdvance", (c, m) => c.payroll.requestAdvance({ employeeId: m.ids.employee, amount: "1", requestDate: today, payrollPeriodId: m.ids.period })],
    ["expenses.updateCategory", (c, m) => c.expenses.updateCategory({ id: m.ids.category, name: `${MARK} category renamed` })],
    ["expenses.deleteCategory", (c, m) => c.expenses.deleteCategory({ id: m.ids.spareCategory })],
    ["expenses.create", (c, m) => c.expenses.create({ ...expenseBody(m), isReimbursable: true, reimbursedTo: m.userId })],
    ["expenses.create with a business-wide account", (c, m) => c.expenses.create({ ...expenseBody(m), accountId: m.ids.shared })],
    ["expenses.deleteAttachment", (c, m) => c.expenses.deleteAttachment({ id: m.ids.expenseFile })],
    ["dailySales.deleteAttachment", (c, m) => c.dailySales.deleteAttachment({ id: m.ids.saleFile })],
    ["alerts.updateConfig", (c, m) => c.alerts.updateConfig({ id: m.ids.alert, minBalance: "888888" })],
    ["alerts.markRead", (c, m) => c.alerts.markRead({ id: m.ids.alertLog })],
    ["alerts.createConfig", (c, m) => c.alerts.createConfig({ locationId: m.locationId, accountId: m.ids.shared })],
    ["alerts.deleteConfig", (c, m) => c.alerts.deleteConfig({ id: m.ids.alert })],
    ["supplierPrices.record", (c, m) => c.supplierPrices.record({ supplierId: m.ids.supplier, billId: m.ids.bill, locationId: m.locationId, itemName: "own", unitPrice: "1", priceDate: today })],
    ["supplierPrices.updateRule", (c, m) => c.supplierPrices.updateRule({ id: m.ids.rule, expectedPrice: "2" })],
    ["supplierPrices.deleteRule", (c, m) => c.supplierPrices.deleteRule({ id: m.ids.rule })],
    ["feedback.responses", (c, m) => c.feedback.responses({ questionnaireId: m.ids.questionnaire })],
    ["feedback.updateQuestionnaire", (c, m) => c.feedback.updateQuestionnaire({ id: m.ids.questionnaire, title: `${MARK} survey renamed` })],
    ["feedback.submitResponse", (c, m) => c.feedback.submitResponse({ questionnaireId: m.ids.questionnaire, answers: {} })],
    ["feedback.deleteQuestionnaire", (c, m) => c.feedback.deleteQuestionnaire({ id: m.ids.questionnaire })],
    ["payrollSettings.update", (c, m) => c.payrollSettings.update({ locationId: m.locationId, nhifRate: "2" })],
    ["payrollSettings.get", (c, m) => c.payrollSettings.get({ locationId: m.locationId })],
    ["integrations.listDeliveries", (c, m) => c.integrations.listDeliveries({ webhookId: m.ids.webhook })],
    ["notifications.markRead", (c, m) => c.notifications.markRead({ id: m.ids.notification })],
    ["notifications.delete", (c, m) => c.notifications.delete({ id: m.ids.notification2 })],
    ["bills.create", (c, m) => c.bills.create({ ...billBody(m.locationId), supplierId: m.ids.supplier, categoryId: m.ids.category, liabilityAccountId: m.ids.coaRevenue })],
    ["bills.updateRecurring", (c, m) => c.bills.updateRecurring({ id: m.ids.recurring, categoryId: m.ids.category })],
    ["subscriptions.recordPayment", (c, m) => c.subscriptions.recordPayment({ subscriptionId: m.ids.subscription, paymentMethod: "cash", accountId: m.ids.account, allowEarly: true })],
    ["paymentMethods.assignToLocation", (c, m) => c.paymentMethods.assignToLocation({ locationId: m.locationId, paymentMethodId: m.ids.method, linkedAccountId: m.ids.shared })],
    ["debts.create", (c, m) => c.debts.create({ locationId: m.locationId, creditorName: "own", totalAmount: "1", destinationAccountId: m.ids.account })],
    ["dashboard.resetValidation", (c) => c.dashboard.resetValidation()],
    ["locations.delete", async (c, m) => {
      const spare = await insert(s.locations, { businessId: m.businessId, name: "spare", slug: `spare-${stamp}` });
      return c.locations.delete({ id: spare });
    }],
  ];

  it.each(allowed)("%s", async (_name, call) => {
    await expect(call(await a.caller(), a, b)).resolves.toBeDefined();
  });

  it("lists business-wide and branch accounts", async () => {
    const ids = (await (await a.caller()).accounts.list()).map((row) => row.id);
    expect(ids).toEqual(expect.arrayContaining([a.ids.account, a.ids.shared]));
  });
});

describe("the v1 REST subscriptions endpoint", () => {
  it("refuses another business's payment account and accepts its own", async () => {
    const rawKey = generateApiKey();
    await insert(s.apiKeys, {
      businessId: b.businessId,
      name: "record scope key",
      keyHash: await hashApiKey(rawKey, 4),
      keyPrefix: getKeyPrefix(rawKey),
      scopes: ["subscriptions:write"],
    });
    const app = new Hono<{ Variables: ApiKeyVariables }>();
    app.route("/api/v1/subscriptions", subscriptionsV1);
    const pay = (accountId: number) =>
      app.fetch(
        new Request(`http://localhost/api/v1/subscriptions/${b.ids.subscription}/payments`, {
          method: "POST",
          headers: { Authorization: `Bearer ${rawKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ paymentMethod: "cash", accountId }),
        }),
      );

    const before = await snapshot();
    const refused = await pay(a.ids.account);
    expect(refused.status).toBe(404);
    expect(await snapshot()).toBe(before);

    const allowed = await pay(b.ids.account);
    expect(allowed.status).toBe(201);
  });
});

describe("the platform administrator", () => {
  it("can still read enquiries and change platform-wide rates", async () => {
    const ctx = await createContext({
      req: new Request("http://localhost/api/trpc", { headers: { cookie: `finaflow_token=${a.token}` } }),
      resHeaders: new Headers(),
    } as never);
    const admin = appRouter.createCaller({ ...ctx, user: { ...ctx.user!, accountId: PLATFORM } });
    await expect(admin.inquiry.list()).resolves.toBeInstanceOf(Array);
    await expect(admin.walletManagement.rates.manualUpdate({ fromCurrency: "XTS", toCurrency: "KES", rate: "1" })).resolves.toMatchObject({ success: true });
  });
});

describe("branch-limited staff", () => {
  let manager: () => Promise<Caller>;
  let otherBranch: number;
  let otherAccount: number;

  beforeAll(async () => {
    otherBranch = await insert(s.locations, { businessId: a.businessId, name: `${MARK} second branch`, slug: `second-${stamp}` });
    otherAccount = await insert(s.accounts, { businessId: a.businessId, locationId: otherBranch, name: `${MARK} second till`, type: "cash" });
    const own = await register("scopem");
    await getDb().update(s.users).set({ role: "manager", accountId: a.accountId, accountRefId: null, currentBusinessId: a.businessId } as never)
      .where(eq(s.users.id, own.userId));
    await insert(s.userBusinesses, { userId: own.userId, businessId: a.businessId, role: "manager", isActive: true });
    await insert(s.userLocations, { userId: own.userId, locationId: a.locationId, isActive: true });
    await insert(s.appSettings, { businessId: a.businessId, key: "enforceLocationAssignment", value: "true" });
    manager = () => callerFor(own.token);
  });

  it("works at the assigned branch and with business-wide accounts", async () => {
    const c = await manager();
    const ids = (await c.accounts.list()).map((row) => row.id);
    expect(ids).toEqual(expect.arrayContaining([a.ids.account, a.ids.shared]));
    expect(ids).not.toContain(otherAccount);
    await expect(c.mpesa.list({ locationId: a.locationId })).resolves.toBeInstanceOf(Array);
    await expect(c.payrollSettings.get({ locationId: a.locationId })).resolves.not.toBeNull();
    await expect(c.accounts.ledger({ accountId: a.ids.shared })).resolves.toBeInstanceOf(Array);
    await expect(c.locations.listByBusinessId({ businessId: a.businessId })).resolves.toHaveLength(1);
  });

  it("is refused at another branch", async () => {
    const c = await manager();
    await expect(c.mpesa.list({ locationId: otherBranch })).rejects.toThrow();
    await expect(c.accounts.ledger({ accountId: otherAccount })).rejects.toThrow();
    await expect(c.payrollSettings.get({ locationId: otherBranch })).rejects.toThrow();
  });
});

describe("an allocated partner", () => {
  let partner: () => Promise<Caller>;

  beforeAll(async () => {
    const own = await register("scopep");
    const [account] = await getDb().select().from(s.customerAccounts).where(eq(s.customerAccounts.accountId, own.accountId));
    const [clientAccount] = await getDb().select().from(s.customerAccounts).where(eq(s.customerAccounts.accountId, a.accountId));
    await getDb().update(s.users).set({ userType: "partner", currentBusinessId: a.businessId, accountRefId: clientAccount.id } as never).where(eq(s.users.id, own.userId));
    await insert(s.userBusinesses, { userId: own.userId, businessId: a.businessId, role: "viewer", isActive: true });
    await insert(s.partnerAllocations, {
      ownerAccountId: clientAccount.id, ownerBusinessId: a.businessId, partnerAccountId: account.id, inviteId: own.userId,
      partnerUserId: own.userId, rightsProfile: "manage", status: "active", createdBy: a.userId,
    });
    partner = () => callerFor(own.token);
  });

  it("works on the client business", async () => {
    const c = await partner();
    await expect(c.journal.list({ businessId: a.businessId })).resolves.toBeDefined();
    await expect(c.chartOfAccounts.list({ businessId: a.businessId })).resolves.toBeDefined();
    await expect(c.reports.trialBalance({ businessId: a.businessId, asOfDate: today })).resolves.toBeDefined();
    await expect(c.accounts.ledger({ accountId: a.ids.shared })).resolves.toBeInstanceOf(Array);
    await expect(c.items.list({ businessId: a.businessId })).resolves.toBeDefined();
  });

  it("cannot wipe the client's books or hand out access to them", async () => {
    const c = await partner();
    const before = await snapshot();
    await expect(c.dashboard.resetValidation()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c.dashboard.resetAllTransactions()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c.partner.generateInvite({ businessId: a.businessId, rightsProfile: "manage" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c.partner.revoke({ allocationId: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c.partner.calculate({ year: 2025, month: 1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await snapshot()).toBe(before);
  });
});
