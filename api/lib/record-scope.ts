// ABOUTME: Branch-aware checks that a record id in a request belongs to the caller's current business.
// ABOUTME: Adds money accounts, categories and business ids to the checks in tenant-scope.ts.
import { TRPCError } from "@trpc/server";
import { and, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import { accounts, expenseCategories, userBusinesses } from "@db/schema";
import { getDb } from "../queries/connection";
import { getCurrentBusinessLocationIds } from "../middleware";
import { requireCurrentBusinessId } from "./tenant-scope";

type Ctx = Parameters<typeof getCurrentBusinessLocationIds>[0];

function notFound(what: string): never {
  throw new TRPCError({ code: "NOT_FOUND", message: `${what} not found in this business` });
}

function forbidden(message: string): never {
  throw new TRPCError({ code: "FORBIDDEN", message });
}

/** A user's role in a business, only while the membership is active. */
export async function getMembership(userId: number, businessId: number) {
  const [membership] = await getDb().select({ role: userBusinesses.role }).from(userBusinesses)
    .where(and(eq(userBusinesses.userId, userId), eq(userBusinesses.businessId, businessId), eq(userBusinesses.isActive, true)))
    .limit(1);
  return membership ?? null;
}

/** The current business, only while the caller is an active member of it. */
export async function requireCurrentBusiness(ctx: Ctx): Promise<number> {
  if (!ctx.user) forbidden("No active business context available.");
  return requireCurrentBusinessId(ctx.user);
}

/** A business id sent by the client must be the current business. */
export async function requireOwnBusiness(ctx: Ctx, businessId: number): Promise<number> {
  if ((await requireCurrentBusiness(ctx)) !== businessId) {
    forbidden("Unauthorized access to this business");
  }
  return businessId;
}

/**
 * Money and chart-of-accounts rows the caller may use: those at an authorized branch,
 * plus business-wide rows (no branch) of the current business.
 */
export async function ownAccountsFilter(ctx: Ctx): Promise<SQL> {
  const businessId = await requireCurrentBusiness(ctx);
  const locationIds = await getCurrentBusinessLocationIds(ctx);
  const shared = and(isNull(accounts.locationId), eq(accounts.businessId, businessId))!;
  if (locationIds.length === 0) return shared;
  const atBranch = and(
    inArray(accounts.locationId, locationIds),
    or(isNull(accounts.businessId), eq(accounts.businessId, businessId)),
  )!;
  return or(atBranch, shared)!;
}

export async function requireOwnAccount(ctx: Ctx, accountId: number): Promise<typeof accounts.$inferSelect> {
  const [account] = await getDb().select().from(accounts)
    .where(and(eq(accounts.id, accountId), isNull(accounts.deletedAt), await ownAccountsFilter(ctx)))
    .limit(1);
  if (!account) notFound("Account");
  return account;
}

/** Expense categories belong to one business; legacy rows without one are shared. */
export async function requireUsableCategory(ctx: Ctx, categoryId: number): Promise<void> {
  const businessId = await requireCurrentBusiness(ctx);
  const [category] = await getDb().select({ businessId: expenseCategories.businessId }).from(expenseCategories)
    .where(eq(expenseCategories.id, categoryId)).limit(1);
  if (!category || (category.businessId !== null && category.businessId !== businessId)) notFound("Category");
}
