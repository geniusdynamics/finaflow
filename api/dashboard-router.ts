import { z } from "zod";
import { createRouter, authedQuery, ownerQuery, getCurrentBusinessLocationIds, requireAuthorizedLocation, getRolePermissionsWithCache, PERMISSIONS } from "./middleware";
import { TRPCError } from "@trpc/server";
import { assertBusinessMember, type Caller } from "./lib/tenant-scope";
import { getDb } from "./queries/connection";
import { dailySales, expenses, bills, accounts, mpesaTransactions, mobileWalletTransactions, recurringBillTemplates, payrollPeriods } from "@db/schema";
import { eq, and, isNull, sql, desc } from "drizzle-orm";
import { d, Decimal } from "./lib/decimal";
import { resetBusinessTransactions, validatePreReset, createResetSnapshot } from "./lib/business-reset";

/** Wiping the books needs ownership of this business; a global owner role or a partner allocation is not enough. */
async function requireBusinessOwner(user: Caller & { accessSource?: string }): Promise<number> {
  const businessId = user.currentBusiness?.id ?? user.currentBusinessId;
  if (!businessId) throw new Error("No active business available.");
  const { role } = await assertBusinessMember(user, businessId);
  if (user.accessSource === "allocated" || role !== "owner") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Only an owner of this business can reset its transactions" });
  }
  return businessId;
}

export const dashboardRouter = createRouter({
  summary: authedQuery
    .input(z.object({ dateFrom: z.string(), dateTo: z.string(), locationId: z.number().optional() }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      let locationFilter: number[] | null = null;
      if (input.locationId) {
        await requireAuthorizedLocation(ctx, input.locationId);
        locationFilter = [input.locationId];
      } else {
        locationFilter = await getCurrentBusinessLocationIds(ctx);
        if (locationFilter.length === 0) {
          return {
            totalSales: "0", totalExpenses: "0", totalBillsDue: "0", totalUnpaidSales: "0", netCashflow: "0",
            previousPeriodTotals: { totalSales: "0", totalExpenses: "0" },
            cashPosition: { total: "0", byType: { cash: "0", bank: "0", wallet: "0", other: "0" } },
            accounts: [], mpesa: { totalIn: "0", totalOut: "0", totalFees: "0" },
            wallet: { totalIn: "0", totalOut: "0", totalFees: "0" },
          };
        }
      }
      const locIdSql = sql.join(locationFilter.map(id => sql`${id}`), sql`, `);

      // Prior period window: same length, immediately preceding dateFrom..dateTo.
      // Computed in JS so we don't depend on DB-specific date math.
      const fromDate = new Date(`${input.dateFrom}T00:00:00Z`);
      const toDate = new Date(`${input.dateTo}T00:00:00Z`);
      const periodMs = toDate.getTime() - fromDate.getTime();
      const priorTo = new Date(fromDate.getTime() - 86400000);
      const priorFrom = new Date(priorTo.getTime() - periodMs);
      const priorFromStr = priorFrom.toISOString().split("T")[0];
      const priorToStr = priorTo.toISOString().split("T")[0];

      const salesConditions = [sql`${dailySales.saleDate} BETWEEN ${input.dateFrom} AND ${input.dateTo}`, isNull(dailySales.deletedAt), sql`${dailySales.locationId} IN (${locIdSql})`];
      const salesR = await db.select({ total: sql<string>`COALESCE(SUM(${dailySales.netSales}), 0)` }).from(dailySales).where(and(...salesConditions));

      const expConditions = [sql`${expenses.expenseDate} BETWEEN ${input.dateFrom} AND ${input.dateTo}`, isNull(expenses.deletedAt), sql`${expenses.locationId} IN (${locIdSql})`];
      const expR = await db.select({ total: sql<string>`COALESCE(SUM(${expenses.amount}), 0)` }).from(expenses).where(and(...expConditions));

      const billsConditions = [sql`${bills.dueDate} >= ${input.dateFrom} AND ${bills.dueDate} <= ${input.dateTo}`, isNull(bills.deletedAt), sql`${bills.status} IN ('pending','partial','overdue')`, sql`${bills.locationId} IN (${locIdSql})`];
      const billsR = await db.select({ total: sql<string>`COALESCE(SUM(${bills.balanceDue}), 0)` }).from(bills).where(and(...billsConditions));

      const unpaidR = await db.select({ total: sql<string>`COALESCE(SUM(${dailySales.unpaidAmount}), 0)` }).from(dailySales).where(and(...salesConditions));

      const accts = await db.select().from(accounts).where(and(sql`${accounts.locationId} IN (${locIdSql})`, isNull(accounts.deletedAt), eq(accounts.isActive, true), isNull(accounts.accountType)));

      // Prior period totals for the trend % on KPI cards.
      const priorSalesConditions = [sql`${dailySales.saleDate} BETWEEN ${priorFromStr} AND ${priorToStr}`, isNull(dailySales.deletedAt), sql`${dailySales.locationId} IN (${locIdSql})`];
      const priorSalesR = await db.select({ total: sql<string>`COALESCE(SUM(${dailySales.netSales}), 0)` }).from(dailySales).where(and(...priorSalesConditions));
      const priorExpConditions = [sql`${expenses.expenseDate} BETWEEN ${priorFromStr} AND ${priorToStr}`, isNull(expenses.deletedAt), sql`${expenses.locationId} IN (${locIdSql})`];
      const priorExpR = await db.select({ total: sql<string>`COALESCE(SUM(${expenses.amount}), 0)` }).from(expenses).where(and(...priorExpConditions));

      // Aggregate cash position by account.type using decimal.js for safety.
      const cashPosition = accts.reduce(
        (acc, a) => {
          const balance = d(a.currentBalance);
          acc.total = acc.total.plus(balance);
          const t = (a.type ?? "other").toLowerCase();
          if (t === "cash") acc.byType.cash = acc.byType.cash.plus(balance);
          else if (t === "bank") acc.byType.bank = acc.byType.bank.plus(balance);
          else if (t === "wallet") acc.byType.wallet = acc.byType.wallet.plus(balance);
          else acc.byType.other = acc.byType.other.plus(balance);
          return acc;
        },
        { total: d(0), byType: { cash: d(0), bank: d(0), wallet: d(0), other: d(0) } },
      );
      const mpR = await db.select({
        totalIn: sql<string>`COALESCE(SUM(CASE WHEN ${mpesaTransactions.amount} > 0 THEN ${mpesaTransactions.amount} ELSE 0 END), 0)`,
        totalOut: sql<string>`COALESCE(SUM(CASE WHEN ${mpesaTransactions.amount} < 0 THEN ABS(${mpesaTransactions.amount}) ELSE 0 END), 0)`,
        totalFees: sql<string>`COALESCE(SUM(${mpesaTransactions.txnFee}), 0)`,
      }).from(mpesaTransactions).where(and(sql`${mpesaTransactions.txnDate} BETWEEN ${input.dateFrom} AND ${input.dateTo}`, isNull(mpesaTransactions.deletedAt), sql`${mpesaTransactions.locationId} IN (${locIdSql})`));

      const walletR = await db.select({
        totalIn: sql<string>`COALESCE(SUM(CASE WHEN ${mobileWalletTransactions.direction} = 'in' THEN CAST(${mobileWalletTransactions.amount} AS DECIMAL) ELSE 0 END), 0)`,
        totalOut: sql<string>`COALESCE(SUM(CASE WHEN ${mobileWalletTransactions.direction} = 'out' AND ${mobileWalletTransactions.txnType} <> 'charge' THEN CAST(${mobileWalletTransactions.amount} AS DECIMAL) ELSE 0 END), 0)`,
        totalFees: sql<string>`COALESCE(SUM(CASE WHEN ${mobileWalletTransactions.txnType} = 'charge' THEN ABS(CAST(${mobileWalletTransactions.amount} AS DECIMAL)) ELSE CAST(${mobileWalletTransactions.txnFee} AS DECIMAL) END), 0)`,
      }).from(mobileWalletTransactions).where(and(sql`${mobileWalletTransactions.txnDate} BETWEEN ${input.dateFrom} AND ${input.dateTo}`, isNull(mobileWalletTransactions.deletedAt), sql`${mobileWalletTransactions.locationId} IN (${locIdSql})`));

      return {
        totalSales: salesR[0]?.total ?? "0", totalExpenses: expR[0]?.total ?? "0",
        totalBillsDue: billsR[0]?.total ?? "0",
        totalUnpaidSales: unpaidR[0]?.total ?? "0",
        netCashflow: d(salesR[0]?.total ?? "0").minus(d(expR[0]?.total ?? "0")).toFixed(2),
        previousPeriodTotals: {
          totalSales: priorSalesR[0]?.total ?? "0",
          totalExpenses: priorExpR[0]?.total ?? "0",
        },
        cashPosition: {
          total: cashPosition.total.toFixed(2),
          byType: {
            cash: cashPosition.byType.cash.toFixed(2),
            bank: cashPosition.byType.bank.toFixed(2),
            wallet: cashPosition.byType.wallet.toFixed(2),
            other: cashPosition.byType.other.toFixed(2),
          },
        },
        accounts: accts.map((a) => ({ id: a.id, name: a.name, type: a.type, currentBalance: a.currentBalance })),
        mpesa: { totalIn: mpR[0]?.totalIn ?? "0", totalOut: mpR[0]?.totalOut ?? "0", totalFees: mpR[0]?.totalFees ?? "0" },
        wallet: { totalIn: walletR[0]?.totalIn ?? "0", totalOut: walletR[0]?.totalOut ?? "0", totalFees: walletR[0]?.totalFees ?? "0" },
      };
    }),

  cashflowTrend: authedQuery
    .input(z.object({ dateFrom: z.string(), dateTo: z.string(), locationId: z.number().optional() }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      let locationFilter: number[] | null = null;
      if (input.locationId) {
        await requireAuthorizedLocation(ctx, input.locationId);
        locationFilter = [input.locationId];
      } else {
        locationFilter = await getCurrentBusinessLocationIds(ctx);
        if (locationFilter.length === 0) return { days: [] };
      }
      const locIdSql = sql.join(locationFilter.map(id => sql`${id}`), sql`, `);

      // Build a dense date array between dateFrom and dateTo (inclusive).
      // Using UTC dates to match the YYYY-MM-DD string format used elsewhere.
      const from = new Date(`${input.dateFrom}T00:00:00Z`);
      const to = new Date(`${input.dateTo}T00:00:00Z`);
      const dayCount = Math.max(0, Math.round((to.getTime() - from.getTime()) / 86400000) + 1);
      const dayMap = new Map<string, { date: string; sales: string; expenses: string; net: string }>();
      for (let i = 0; i < dayCount; i++) {
        const d2 = new Date(from.getTime() + i * 86400000);
        const dateStr = d2.toISOString().split("T")[0];
        dayMap.set(dateStr, { date: dateStr, sales: "0", expenses: "0", net: "0" });
      }

      const salesByDay = await db.select({
        day: sql<string>`to_char(${dailySales.saleDate}, 'YYYY-MM-DD')`,
        total: sql<string>`COALESCE(SUM(${dailySales.netSales}), 0)`,
      }).from(dailySales).where(and(sql`${dailySales.saleDate} BETWEEN ${input.dateFrom} AND ${input.dateTo}`, isNull(dailySales.deletedAt), sql`${dailySales.locationId} IN (${locIdSql})`)).groupBy(sql`${dailySales.saleDate}`);

      const expByDay = await db.select({
        day: sql<string>`to_char(${expenses.expenseDate}, 'YYYY-MM-DD')`,
        total: sql<string>`COALESCE(SUM(${expenses.amount}), 0)`,
      }).from(expenses).where(and(sql`${expenses.expenseDate} BETWEEN ${input.dateFrom} AND ${input.dateTo}`, isNull(expenses.deletedAt), sql`${expenses.locationId} IN (${locIdSql})`)).groupBy(sql`${expenses.expenseDate}`);

      for (const row of salesByDay) {
        const entry = dayMap.get(row.day);
        if (entry) entry.sales = row.total;
      }
      for (const row of expByDay) {
        const entry = dayMap.get(row.day);
        if (entry) entry.expenses = row.total;
      }
      for (const entry of dayMap.values()) {
        entry.net = d(entry.sales).minus(d(entry.expenses)).toFixed(2);
      }
      return { days: Array.from(dayMap.values()) };
    }),

  alerts: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    const today = new Date().toISOString().split("T")[0];
    const d7 = new Date(Date.now() + 7 * 86400000).toISOString().split("T")[0];
    const d30 = new Date(Date.now() + 30 * 86400000).toISOString().split("T")[0];
    const locIds = await getCurrentBusinessLocationIds(ctx);
    if (locIds.length === 0) return { overdueBills: [], upcomingBills7: [], upcomingBills30: [], lowBalanceAccounts: [], upcomingRecurring: [], today };
    const acctLocFilter = sql`${accounts.locationId} IN (${sql.join(locIds.map(id => sql`${id}`), sql`, `)})`;
    const recurLocFilter = sql`${recurringBillTemplates.locationId} IN (${sql.join(locIds.map(id => sql`${id}`), sql`, `)})`;

    const user = ctx.user;
    const canViewBills = user ? getRolePermissionsWithCache(user.role).includes(PERMISSIONS.BILLS_VIEW) : false;

    let overdue: typeof bills.$inferSelect[] = [];
    let up7: typeof bills.$inferSelect[] = [];
    let up30: typeof bills.$inferSelect[] = [];
    if (canViewBills) {
      const billLocFilter = sql`${bills.locationId} IN (${sql.join(locIds.map(id => sql`${id}`), sql`, `)})`;
      overdue = await db.select().from(bills).where(and(sql`${bills.dueDate} < ${today}`, isNull(bills.deletedAt), sql`${bills.status} IN ('pending','partial')`, billLocFilter)).limit(10);
      up7 = await db.select().from(bills).where(and(sql`${bills.dueDate} BETWEEN ${today} AND ${d7}`, isNull(bills.deletedAt), sql`${bills.status} IN ('pending','partial')`, billLocFilter)).orderBy(bills.dueDate).limit(10);
      up30 = await db.select().from(bills).where(and(sql`${bills.dueDate} BETWEEN ${d7} AND ${d30}`, isNull(bills.deletedAt), sql`${bills.status} IN ('pending','partial')`, billLocFilter)).orderBy(bills.dueDate).limit(10);
    }
    const lowBal = await db.select().from(accounts).where(and(isNull(accounts.deletedAt), eq(accounts.isActive, true), isNull(accounts.accountType), sql`${accounts.currentBalance} < 5000`, acctLocFilter));
    const recur = await db.select().from(recurringBillTemplates).where(and(isNull(recurringBillTemplates.deletedAt), eq(recurringBillTemplates.isActive, true), sql`${recurringBillTemplates.nextDueDate} <= ${d30}`, recurLocFilter)).orderBy(recurringBillTemplates.nextDueDate).limit(10);

    return { overdueBills: overdue, upcomingBills7: up7, upcomingBills30: up30, lowBalanceAccounts: lowBal, upcomingRecurring: recur, today };
  }),

  billCalendar: authedQuery
    .input(z.object({ dateFrom: z.string().optional(), dateTo: z.string().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const today = new Date().toISOString().split("T")[0];
      const fromD = input?.dateFrom ?? today;
      const toD = input?.dateTo ?? new Date(Date.now() + 90 * 86400000).toISOString().split("T")[0];
      const locIds = await getCurrentBusinessLocationIds(ctx);
      if (locIds.length === 0) return { bills: [], recurring: [], today };
      const billLocFilter = sql`${bills.locationId} IN (${sql.join(locIds.map(id => sql`${id}`), sql`, `)})`;
      const recurLocFilter = sql`${recurringBillTemplates.locationId} IN (${sql.join(locIds.map(id => sql`${id}`), sql`, `)})`;
      const pending = await db.select().from(bills).where(and(sql`${bills.dueDate} BETWEEN ${fromD} AND ${toD}`, isNull(bills.deletedAt), sql`${bills.status} IN ('pending','partial','overdue')`, billLocFilter)).orderBy(bills.dueDate);
      const recur = await db.select().from(recurringBillTemplates).where(and(isNull(recurringBillTemplates.deletedAt), eq(recurringBillTemplates.isActive, true), sql`${recurringBillTemplates.nextDueDate} BETWEEN ${fromD} AND ${toD}`, recurLocFilter)).orderBy(recurringBillTemplates.nextDueDate);
      return { bills: pending, recurring: recur, today };
    }),

  feeAnalysis: authedQuery
    .input(z.object({ dateFrom: z.string().optional(), dateTo: z.string().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const locIds = await getCurrentBusinessLocationIds(ctx);
      if (locIds.length === 0) return { totalFees: { total: "0", count: 0 }, feesByType: [], topRecipients: [] };
      const locFilter = sql`${mobileWalletTransactions.locationId} IN (${sql.join(locIds.map(id => sql`${id}`), sql`, `)})`;
      const conditions = [isNull(mobileWalletTransactions.deletedAt), locFilter];
      if (input?.dateFrom && input?.dateTo) conditions.push(sql`${mobileWalletTransactions.txnDate} BETWEEN ${input.dateFrom} AND ${input.dateTo}`);

      // Statement imports carry fees as separate charge rows; SMS imports carry them in txnFee.
      const feeExpr = sql`CASE WHEN ${mobileWalletTransactions.txnType} = 'charge' THEN ABS(CAST(${mobileWalletTransactions.amount} AS DECIMAL)) ELSE CAST(${mobileWalletTransactions.txnFee} AS DECIMAL) END`;

      const totalFees = await db.select({
        total: sql<string>`COALESCE(SUM(${feeExpr}), 0)`,
        count: sql<number>`COUNT(*)`,
      }).from(mobileWalletTransactions).where(and(...conditions));
      const feesByType = await db.select({
        txnType: mobileWalletTransactions.txnType,
        totalFees: sql<string>`COALESCE(SUM(${feeExpr}), 0)`,
        count: sql<number>`COUNT(*)`,
        avgFee: sql<string>`COALESCE(AVG(${feeExpr}), 0)`,
      }).from(mobileWalletTransactions).where(and(...conditions)).groupBy(mobileWalletTransactions.txnType);
      const topRecipients = await db.select({
        partyName: mobileWalletTransactions.partyName,
        totalFees: sql<string>`COALESCE(SUM(${feeExpr}), 0)`,
        count: sql<number>`COUNT(*)`,
      }).from(mobileWalletTransactions).where(and(...conditions, sql`(${mobileWalletTransactions.txnType} = 'charge' OR CAST(${mobileWalletTransactions.txnFee} AS DECIMAL) > 0)`)).groupBy(mobileWalletTransactions.partyName).orderBy(sql`SUM(${feeExpr}) DESC`).limit(10);
      return { totalFees: totalFees[0], feesByType, topRecipients };
    }),

  dailyPayments: authedQuery
    .input(z.object({ date: z.string(), locationId: z.number().optional() }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const date = input.date;
      let locationFilter: number[] | null = null;
      if (input.locationId) {
        await requireAuthorizedLocation(ctx, input.locationId);
        locationFilter = [input.locationId];
      } else {
        locationFilter = await getCurrentBusinessLocationIds(ctx);
        if (locationFilter.length === 0) return { billPayments: [], expenses: [], payroll: [], mpesa: [] };
      }
      const locIdSql = sql.join(locationFilter.map(id => sql`${id}`), sql`, `);

      const billsConditions = [isNull(bills.deletedAt), sql`DATE(${bills.dueDate}) = ${date}`, sql`${bills.status} IN ('pending','partial','overdue')`, sql`${bills.locationId} IN (${locIdSql})`];
      const billPaymentsToday = await db.select().from(bills).where(and(...billsConditions)).orderBy(desc(bills.dueDate));

      const expConditions = [sql`DATE(${expenses.expenseDate}) = ${date}`, isNull(expenses.deletedAt), sql`${expenses.locationId} IN (${locIdSql})`];
      const expensesToday = await db.select().from(expenses).where(and(...expConditions)).orderBy(desc(expenses.expenseDate));

      const payrollConditions = [sql`DATE(${payrollPeriods.paymentDate}) = ${date}`, isNull(payrollPeriods.deletedAt), sql`${payrollPeriods.locationId} IN (${locIdSql})`];
      const payrollToday = await db.select().from(payrollPeriods).where(and(...payrollConditions)).orderBy(desc(payrollPeriods.paymentDate));

      const mpesaConditions = [sql`DATE(${mpesaTransactions.txnDate}) = ${date}`, isNull(mpesaTransactions.deletedAt), sql`${mpesaTransactions.locationId} IN (${locIdSql})`];
      const mpesaToday = await db.select().from(mpesaTransactions).where(and(...mpesaConditions)).orderBy(desc(mpesaTransactions.txnDate));

      const walletConditions = [sql`DATE(${mobileWalletTransactions.txnDate}) = ${date}`, isNull(mobileWalletTransactions.deletedAt), sql`${mobileWalletTransactions.locationId} IN (${locIdSql})`];
      const walletToday = await db.select().from(mobileWalletTransactions).where(and(...walletConditions)).orderBy(desc(mobileWalletTransactions.txnDate));

      return { billPayments: billPaymentsToday, expenses: expensesToday, payroll: payrollToday, mpesa: mpesaToday, wallet: walletToday };
    }),

  previousDayIncome: authedQuery
    .input(z.object({ date: z.string().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const targetDate = input?.date ?? new Date(Date.now() - 86400000).toISOString().split("T")[0];
      const locIds = await getCurrentBusinessLocationIds(ctx);
      if (locIds.length === 0) return { date: targetDate, totalIncome: "0", byBranch: [] };
      const locFilter = sql`${dailySales.locationId} IN (${sql.join(locIds.map(id => sql`${id}`), sql`, `)})`;
      const salesConditions = [sql`DATE(${dailySales.saleDate}) = ${targetDate}`, isNull(dailySales.deletedAt), locFilter];
      const totalR = await db.select({ total: sql<string>`COALESCE(SUM(${dailySales.netSales}), 0)` }).from(dailySales).where(and(...salesConditions));
      const byBranch = await db.select({
        locationId: dailySales.locationId,
        total: sql<string>`COALESCE(SUM(${dailySales.netSales}), 0)`,
      }).from(dailySales).where(and(...salesConditions)).groupBy(dailySales.locationId);
      return { date: targetDate, totalIncome: totalR[0]?.total ?? "0", byBranch };
    }),

  accountBalances: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    const locIds = await getCurrentBusinessLocationIds(ctx);
    if (locIds.length === 0) return { totalBalance: "0.00", byLocation: {} };
    const locFilter = sql`${accounts.locationId} IN (${sql.join(locIds.map(id => sql`${id}`), sql`, `)})`;
    const accts = await db.select().from(accounts).where(and(isNull(accounts.deletedAt), eq(accounts.isActive, true), isNull(accounts.accountType), locFilter));
    const totalBalance = accts.reduce((sum, a) => sum.plus(d(a.currentBalance)), d(0));
    const byLocation = accts.reduce((acc, a) => {
      if (a.locationId === null) {
        return acc;
      }
      if (!acc[a.locationId]) acc[a.locationId] = d(0);
      acc[a.locationId] = acc[a.locationId].plus(d(a.currentBalance));
      return acc;
    }, {} as Record<number, Decimal>);
    const byLocationPlain: Record<string, string> = {};
    for (const [k, v] of Object.entries(byLocation)) {
      byLocationPlain[k] = v.toFixed(2);
    }
    return { totalBalance: totalBalance.toFixed(2), byLocation: byLocationPlain };
  }),

  billsSummary: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    const locIds = await getCurrentBusinessLocationIds(ctx);
    if (locIds.length === 0) {
      return { bills: { week: { total: "0", count: 0 }, month: { total: "0", count: 0 }, year: { total: "0", count: 0 } }, recurring: { week: { total: "0", count: 0 }, month: { total: "0", count: 0 }, year: { total: "0", count: 0 } } };
    }
    const billLocFilter = sql`${bills.locationId} IN (${sql.join(locIds.map(id => sql`${id}`), sql`, `)})`;
    const recurLocFilter = sql`${recurringBillTemplates.locationId} IN (${sql.join(locIds.map(id => sql`${id}`), sql`, `)})`;
    const today = new Date().toISOString().split("T")[0];
    const weekEnd = new Date(Date.now() + 7 * 86400000).toISOString().split("T")[0];
    const monthEnd = new Date(Date.now() + 30 * 86400000).toISOString().split("T")[0];
    const yearEnd = new Date(Date.now() + 365 * 86400000).toISOString().split("T")[0];

    const [billsWeek] = await db.select({ total: sql<string>`COALESCE(SUM(${bills.balanceDue}), 0)`, count: sql<number>`COUNT(*)` }).from(bills).where(and(sql`${bills.dueDate} BETWEEN ${today} AND ${weekEnd}`, isNull(bills.deletedAt), sql`${bills.status} IN ('pending','partial','overdue')`, billLocFilter));
    const [billsMonth] = await db.select({ total: sql<string>`COALESCE(SUM(${bills.balanceDue}), 0)`, count: sql<number>`COUNT(*)` }).from(bills).where(and(sql`${bills.dueDate} BETWEEN ${today} AND ${monthEnd}`, isNull(bills.deletedAt), sql`${bills.status} IN ('pending','partial','overdue')`, billLocFilter));
    const [billsYear] = await db.select({ total: sql<string>`COALESCE(SUM(${bills.balanceDue}), 0)`, count: sql<number>`COUNT(*)` }).from(bills).where(and(sql`${bills.dueDate} BETWEEN ${today} AND ${yearEnd}`, isNull(bills.deletedAt), sql`${bills.status} IN ('pending','partial','overdue')`, billLocFilter));

    const [recurWeek] = await db.select({ total: sql<string>`COALESCE(SUM(${recurringBillTemplates.amount}), 0)`, count: sql<number>`COUNT(*)` }).from(recurringBillTemplates).where(and(isNull(recurringBillTemplates.deletedAt), eq(recurringBillTemplates.isActive, true), sql`${recurringBillTemplates.nextDueDate} BETWEEN ${today} AND ${weekEnd}`, recurLocFilter));
    const [recurMonth] = await db.select({ total: sql<string>`COALESCE(SUM(${recurringBillTemplates.amount}), 0)`, count: sql<number>`COUNT(*)` }).from(recurringBillTemplates).where(and(isNull(recurringBillTemplates.deletedAt), eq(recurringBillTemplates.isActive, true), sql`${recurringBillTemplates.nextDueDate} BETWEEN ${today} AND ${monthEnd}`, recurLocFilter));
    const [recurYear] = await db.select({ total: sql<string>`COALESCE(SUM(${recurringBillTemplates.amount}), 0)`, count: sql<number>`COUNT(*)` }).from(recurringBillTemplates).where(and(isNull(recurringBillTemplates.deletedAt), eq(recurringBillTemplates.isActive, true), sql`${recurringBillTemplates.nextDueDate} BETWEEN ${today} AND ${yearEnd}`, recurLocFilter));

    return {
      bills: { week: billsWeek, month: billsMonth, year: billsYear },
      recurring: { week: recurWeek, month: recurMonth, year: recurYear },
    };
  }),

  resetValidation: ownerQuery
    .query(async ({ ctx }) => {
      const businessId = await requireBusinessOwner(ctx.user!);
      const validation = await validatePreReset({ db: getDb(), businessId });
      const snapshot = await createResetSnapshot({ db: getDb(), businessId });
      const totalRecords = Object.values(snapshot.tableCounts).reduce((s, c) => s + c, 0);
      return {
        validation,
        snapshot,
        totalRecords,
        hasRecordsToReset: totalRecords > 0,
      };
    }),

  resetAllTransactions: ownerQuery
    .mutation(async ({ ctx }) => {
      const businessId = await requireBusinessOwner(ctx.user!);

      const db = getDb();
      const userId = ctx.user!.id;

      // Run pre-reset validation
      const validation = await validatePreReset({ db, businessId });
      if (!validation.valid) {
        throw new Error("Pre-reset validation failed. System may be in an unstable state.");
      }

      // Create a pre-reset snapshot for audit trail
      const snapshot = await createResetSnapshot({ db, businessId });

      // Execute the reset
      const resetResult = await resetBusinessTransactions({
        db,
        businessId,
        userId,
      });

      const totalCleared = Object.values(resetResult.results).reduce(
        (sum, r) => sum + r.count,
        0,
      );

      return {
        ...resetResult,
        snapshot,
        summary: {
          totalRecordsCleared: totalCleared,
          tablesAffected: Object.keys(resetResult.results).filter(
            (k) => resetResult.results[k].count > 0,
          ),
          preservedTables: resetResult.preserved,
          resetTimestamp: resetResult.resetAt,
        },
        message: `Reset complete: ${totalCleared} total records cleared across ${Object.keys(resetResult.results).filter((k) => resetResult.results[k].count > 0).length} tables. All ${resetResult.preserved.length} preserved table types remain intact.`,
      };
    }),
});
