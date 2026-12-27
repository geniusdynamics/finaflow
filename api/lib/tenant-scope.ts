// ABOUTME: Shared checks that an id sent in a request belongs to the caller's business or account.
// ABOUTME: Every assertion throws FORBIDDEN; missing and foreign records look the same.
import { TRPCError } from "@trpc/server";
import { and, eq, isNull } from "drizzle-orm";
import { accounts, businesses, items, locations, userBusinesses, users } from "@db/schema";
import { getDb } from "../queries/connection";
import { env } from "./env";

/** The signed-in user as found on `ctx.user`. */
export type Caller = {
  id: number;
  role?: string | null;
  accountId?: string | null;
  currentBusinessId?: number | null;
  currentBusiness?: { id: number } | null;
};

function refuse(message: string): never {
  throw new TRPCError({ code: "FORBIDDEN", message });
}

/** The platform operator: the configured account AND an owner or admin role. */
export function isPlatformAdmin(user?: { role?: string | null; accountId?: string | null } | null): boolean {
  return !!env.superAdminAccount
    && user?.accountId === env.superAdminAccount
    && (user.role === "owner" || user.role === "admin");
}

/** Refuses unless the caller has an active membership in the business. Returns the membership role. */
export async function assertBusinessMember(caller: Caller, businessId: number): Promise<{ role: string | null }> {
  const [membership] = await getDb().select({ role: userBusinesses.role }).from(userBusinesses)
    .where(and(
      eq(userBusinesses.userId, caller.id),
      eq(userBusinesses.businessId, businessId),
      eq(userBusinesses.isActive, true),
    )).limit(1);
  if (!membership) refuse("You do not have access to this business");
  return membership;
}

/** Refuses unless the user belongs to the caller's own account. */
export async function assertUserInAccount(caller: Caller, userId: number) {
  const [target] = await getDb()
    .select({ id: users.id, accountId: users.accountId, role: users.role }).from(users)
    .where(and(eq(users.id, userId), isNull(users.deletedAt))).limit(1);
  if (!target || !caller.accountId || target.accountId !== caller.accountId) {
    refuse("User not found in this account");
  }
  return target;
}

/** Only an owner hands out the owner role, or changes someone who holds it. */
export function assertCanAssignRole(caller: Caller, currentRole: string | null | undefined, newRole: string) {
  if ((currentRole === "owner" || newRole === "owner") && caller.role !== "owner") {
    refuse("Only an owner can change the owner role");
  }
}

/** Ids of the businesses an account owns, for use inside `inArray`. */
export function accountBusinessIds(accountId: string) {
  return getDb().select({ id: businesses.id }).from(businesses).where(eq(businesses.accountId, accountId));
}

/** The caller's current business, only while the membership in it is active. */
export async function requireCurrentBusinessId(caller: Caller): Promise<number> {
  const businessId = caller.currentBusiness?.id ?? caller.currentBusinessId;
  if (!businessId) refuse("No active business");
  await assertBusinessMember(caller, businessId);
  return businessId;
}

export async function assertLocationInCurrentBusiness(caller: Caller, locationId: number): Promise<void> {
  const businessId = await requireCurrentBusinessId(caller);
  const [found] = await getDb().select({ id: locations.id }).from(locations)
    .where(and(eq(locations.id, locationId), eq(locations.businessId, businessId))).limit(1);
  if (!found) refuse("Location not found in this business");
}

/** Money accounts carry their business directly or through their location. */
export async function assertAccountInCurrentBusiness(caller: Caller, accountId: number): Promise<void> {
  const businessId = await requireCurrentBusinessId(caller);
  const [found] = await getDb()
    .select({ businessId: accounts.businessId, locationBusinessId: locations.businessId }).from(accounts)
    .leftJoin(locations, eq(accounts.locationId, locations.id))
    .where(eq(accounts.id, accountId)).limit(1);
  if (!found || (found.businessId ?? found.locationBusinessId) !== businessId) {
    refuse("Account not found in this business");
  }
}

export async function assertItemInCurrentBusiness(caller: Caller, itemId: number): Promise<void> {
  const businessId = await requireCurrentBusinessId(caller);
  const [found] = await getDb()
    .select({ businessId: items.businessId, locationBusinessId: locations.businessId }).from(items)
    .leftJoin(locations, eq(items.locationId, locations.id))
    .where(eq(items.id, itemId)).limit(1);
  if (!found || (found.businessId ?? found.locationBusinessId) !== businessId) {
    refuse("Item not found in this business");
  }
}
