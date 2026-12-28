// ABOUTME: Plan, trial and referral changes follow account roles: an owner or admin of an account
// ABOUTME: makes them, from one of that account's own businesses.
import { and, eq, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { businesses, customerAccounts, userBusinesses, users, type Business } from "@db/schema";
import { getDb } from "../queries/connection";

export const managesAccount = (role: string | null | undefined) => role === "owner" || role === "admin";

/** The business, when this person may change the account it belongs to; otherwise null. */
export async function accountManagerBusiness(userId: number, businessId: number | null | undefined): Promise<Business | null> {
  if (!businessId) return null;
  const [row] = await getDb()
    .select({ business: businesses, accountId: users.accountId, role: users.role, membership: userBusinesses.role })
    .from(users)
    .innerJoin(userBusinesses, and(
      eq(userBusinesses.userId, users.id), eq(userBusinesses.businessId, businessId), eq(userBusinesses.isActive, true)))
    .innerJoin(businesses, eq(businesses.id, userBusinesses.businessId))
    .where(and(eq(users.id, userId), eq(users.isActive, true), isNull(users.deletedAt), isNull(businesses.deletedAt)))
    .limit(1);
  // The stable accountId decides whose person this is; accountRefId follows business switching.
  if (!row || row.accountId !== row.business.accountId) return null;
  return managesAccount(row.role) && managesAccount(row.membership) ? row.business : null;
}

export async function requireAccountManager(userId: number, businessId: number | null | undefined) {
  const business = await accountManagerBusiness(userId, businessId);
  if (!business) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Only an owner or admin of this account can make this change." });
  }
  return business;
}

/** The person's own account, whichever account's business they are working in. */
export async function ownAccount(userId: number) {
  const [row] = await getDb()
    .select({ accountId: users.accountId, role: users.role, accountRefId: customerAccounts.id })
    .from(users)
    .leftJoin(customerAccounts, and(eq(customerAccounts.accountId, users.accountId), isNull(customerAccounts.deletedAt)))
    .where(eq(users.id, userId))
    .limit(1);
  return { accountId: row?.accountId ?? null, accountRefId: row?.accountRefId ?? null, role: row?.role ?? null };
}
