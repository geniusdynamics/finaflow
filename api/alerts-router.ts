import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, authedQuery, getCurrentBusinessLocationIds, requireAuthorizedLocation } from "./middleware";
import { ownAccountsFilter, requireOwnAccount } from "./lib/record-scope";
import { getDb } from "./queries/connection";
import { alertsConfig, alertsLog, accounts, locations } from "@db/schema";
import { eq, desc, and, inArray, or, type AnyColumn } from "drizzle-orm";

type AlertsConfigInsert = typeof alertsConfig.$inferInsert;

type Target = { locationId: number | null; accountId: number | null };

/**
 * Alert rows carry no business, so they are matched through their branch and account.
 * Returns the database filter and the exact test; a row with neither target belongs to nobody.
 */
async function alertScope(ctx: Parameters<typeof getCurrentBusinessLocationIds>[0]) {
  const locationIds = new Set(await getCurrentBusinessLocationIds(ctx));
  const rows = await getDb().select({ id: accounts.id }).from(accounts).where(await ownAccountsFilter(ctx));
  const accountIds = new Set(rows.map((row) => row.id));
  const owns = (row: Target) =>
    (row.locationId !== null || row.accountId !== null) &&
    (row.locationId === null || locationIds.has(row.locationId)) &&
    (row.accountId === null || accountIds.has(row.accountId));
  // An empty list matches nothing, so a caller with no branch and no account sees no rows.
  const filter = (table: { locationId: AnyColumn; accountId: AnyColumn }) =>
    or(inArray(table.locationId, [...locationIds]), inArray(table.accountId, [...accountIds]))!;
  return { owns, filter };
}

async function requireOwnConfig(ctx: Parameters<typeof getCurrentBusinessLocationIds>[0], id: number) {
  const scope = await alertScope(ctx);
  const [row] = await getDb().select().from(alertsConfig).where(eq(alertsConfig.id, id)).limit(1);
  if (!row || !scope.owns(row)) throw new TRPCError({ code: "NOT_FOUND", message: "Alert setting not found" });
}

export const alertsRouter = createRouter({
  // Config CRUD
  listConfig: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    const scope = await alertScope(ctx);
    const rows = await db.select().from(alertsConfig).where(scope.filter(alertsConfig)).orderBy(desc(alertsConfig.createdAt));
    return rows.filter(scope.owns);
  }),

  createConfig: authedQuery
    .input(z.object({
      locationId: z.number().optional(),
      accountId: z.number().optional(),
      minBalance: z.string().default("10000"),
      notifyEmail: z.string().optional(),
      notifyPhone: z.string().optional(),
      isActive: z.boolean().default(true),
    }))
    .mutation(async ({ input, ctx }) => {
      if (input.locationId === undefined && input.accountId === undefined) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Choose a branch or an account for this alert" });
      }
      if (input.locationId !== undefined) await requireAuthorizedLocation(ctx, input.locationId);
      if (input.accountId !== undefined) await requireOwnAccount(ctx, input.accountId);
      const db = getDb();
      const [result] = await db.insert(alertsConfig).values(input as AlertsConfigInsert).returning();
      return { id: result.id, success: true };
    }),

  updateConfig: authedQuery
    .input(z.object({ id: z.number(), minBalance: z.string().optional(), notifyEmail: z.string().optional(), notifyPhone: z.string().optional(), isActive: z.boolean().optional() }))
    .mutation(async ({ input, ctx }) => {
      await requireOwnConfig(ctx, input.id);
      const db = getDb();
      const { id, ...updates } = input;
      await db.update(alertsConfig).set(updates as Partial<AlertsConfigInsert>).where(eq(alertsConfig.id, id));
      return { success: true };
    }),

  deleteConfig: authedQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      await requireOwnConfig(ctx, input.id);
      const db = getDb();
      await db.delete(alertsConfig).where(eq(alertsConfig.id, input.id));
      return { success: true };
    }),

  // Check all alerts (returns current alert states)
  checkAll: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    const scope = await alertScope(ctx);
    const configs = (await db.select().from(alertsConfig)
      .where(and(eq(alertsConfig.isActive, true), scope.filter(alertsConfig)))).filter(scope.owns);
    const alerts: { type: string; severity: "info" | "warning" | "critical"; title: string; message: string; accountId?: number; locationId?: number }[] = [];

    for (const config of configs) {
      if (config.accountId) {
        const acct = await db.select().from(accounts).where(eq(accounts.id, config.accountId)).limit(1);
        if (acct[0] && parseFloat(acct[0].currentBalance) < parseFloat(config.minBalance ?? "0")) {
          const loc = config.locationId ? await db.select().from(locations).where(eq(locations.id, config.locationId)).limit(1) : [];
          alerts.push({
            type: "low_balance",
            severity: "warning",
            title: `Low Balance: ${acct[0].name}`,
            message: `${acct[0].name} at ${loc[0]?.name ?? "Unknown"} is at ${acct[0].currentBalance} (below threshold ${config.minBalance})`,
            accountId: config.accountId,
            locationId: config.locationId ?? undefined,
          });
        }
      }
    }

    // Overdue bills are now managed via notifications.generateOverdueNotifications
    // with a full lifecycle (highlighted → faded → re-highlighted → clearance).
    // They are intentionally excluded here to avoid duplicate entries in the panel.

    return alerts;
  }),

  // Log
  listLog: authedQuery
    .input(z.object({ limit: z.number().default(50) }).optional())
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const scope = await alertScope(ctx);
      const rows = await db.select().from(alertsLog).where(scope.filter(alertsLog))
        .orderBy(desc(alertsLog.createdAt)).limit(input?.limit ?? 50);
      return rows.filter(scope.owns);
    }),

  markRead: authedQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const scope = await alertScope(ctx);
      const [row] = await db.select().from(alertsLog).where(eq(alertsLog.id, input.id)).limit(1);
      if (!row || !scope.owns(row)) throw new TRPCError({ code: "NOT_FOUND", message: "Alert not found" });
      await db.update(alertsLog).set({ isRead: true }).where(eq(alertsLog.id, input.id));
      return { success: true };
    }),
});
