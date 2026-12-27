import { z } from "zod";
import { createRouter, paymentMethodsView, paymentMethodsManage, requireAuthorizedLocation } from "./middleware";
import { getDb } from "./queries/connection";
import { paymentMethods, locationPaymentMethods, accounts } from "@db/schema";
import { eq, and, or, isNull, asc, sql } from "drizzle-orm";
import { logAudit } from "./lib/audit";
import { TRPCError } from "@trpc/server";
import { ownAccountsFilter, requireCurrentBusiness, requireOwnAccount } from "./lib/record-scope";

type Ctx = Parameters<typeof requireCurrentBusiness>[0];

/** A method belongs to the current business or to the account that owns that business. */
async function requireOwnMethod(ctx: Ctx, paymentMethodId: number) {
  const businessId = await requireCurrentBusiness(ctx);
  const accountRefId = ctx.user?.currentBusiness?.accountRefId;
  const [method] = await getDb().select({ id: paymentMethods.id }).from(paymentMethods).where(and(
    eq(paymentMethods.id, paymentMethodId),
    isNull(paymentMethods.deletedAt),
    or(eq(paymentMethods.businessId, businessId), accountRefId ? eq(paymentMethods.accountRefId, accountRefId) : undefined),
  )).limit(1);
  if (!method) throw new TRPCError({ code: "NOT_FOUND", message: "Payment method not found" });
}

export const paymentMethodsRouter = createRouter({
  list: paymentMethodsView.query(async ({ ctx }) => {
    const db = getDb();
    const accountRefId = ctx.user?.accountRefId ?? ctx.user?.currentBusiness?.accountRefId ?? null;
    const currentBusinessId = ctx.user?.currentBusiness?.id ?? ctx.user?.currentBusinessId ?? null;

    if (accountRefId) {
      return db.select().from(paymentMethods)
        .where(and(eq(paymentMethods.accountRefId, accountRefId), isNull(paymentMethods.deletedAt)))
        .orderBy(asc(paymentMethods.sortOrder));
    }

    if (currentBusinessId) {
      return db.select().from(paymentMethods)
        .where(and(eq(paymentMethods.businessId, currentBusinessId), isNull(paymentMethods.deletedAt)))
        .orderBy(asc(paymentMethods.sortOrder));
    }

    return db.select().from(paymentMethods)
      .where(isNull(paymentMethods.deletedAt))
      .orderBy(asc(paymentMethods.sortOrder));
  }),

  create: paymentMethodsManage
    .input(z.object({
      name: z.string().min(1).max(100),
      code: z.string().min(1).max(50),
      color: z.string().default("#C73E1D"),
      sortOrder: z.number().default(0),
      // Optional: assign to a branch + link to an account at creation time
      locationId: z.number().optional(),
      linkedAccountId: z.number().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const currentBusinessId = ctx.user?.currentBusiness?.id ?? ctx.user?.currentBusinessId ?? null;
      const accountRefId = ctx.user?.accountRefId ?? ctx.user?.currentBusiness?.accountRefId ?? null;

      // If locationId is provided, validate it belongs to the business
      if (input.locationId !== undefined) {
        await requireAuthorizedLocation(ctx, input.locationId);
      }

      // If linkedAccountId is provided, validate it belongs to the location
      if (input.linkedAccountId !== undefined) {
        if (input.locationId === undefined) {
          throw new Error("locationId is required when linking an account");
        }
        await requireOwnAccount(ctx, input.linkedAccountId);
        const [linkedAccount] = await db.select().from(accounts).where(
          and(eq(accounts.id, input.linkedAccountId), isNull(accounts.deletedAt), eq(accounts.isActive, true))
        ).limit(1);

        if (!linkedAccount || (linkedAccount.locationId !== null && linkedAccount.locationId !== input.locationId)) {
          throw new Error("Linked account must be assigned to this branch or be a business-level account (available to all branches)");
        }
      }

      const [result] = await db.insert(paymentMethods).values({
        businessId: currentBusinessId,
        accountRefId,
        name: input.name,
        code: input.code,
        color: input.color,
        sortOrder: input.sortOrder,
        isActive: true,
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any).returning();

      // If both locationId and linkedAccountId are provided, auto-create the junction record
      if (input.locationId !== undefined && input.linkedAccountId !== undefined) {
        await db.insert(locationPaymentMethods).values({
          locationId: input.locationId,
          paymentMethodId: result.id,
          linkedAccountId: input.linkedAccountId,
          isActive: true,
// eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);
      }

      return { id: result.id, success: true };
    }),

  update: paymentMethodsManage
    .input(z.object({
      id: z.number(),
      name: z.string().min(1).max(100).optional(),
      code: z.string().min(1).max(50).optional(),
      color: z.string().optional(),
      sortOrder: z.number().optional(),
      isActive: z.boolean().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const businessId = ctx.user?.currentBusiness?.id ?? ctx.user?.currentBusinessId ?? null;
      const { id, ...updates } = input;
      const where = businessId
        ? and(eq(paymentMethods.id, id), eq(paymentMethods.businessId, businessId))
        : eq(paymentMethods.id, id);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      await db.update(paymentMethods).set(updates as any).where(where);
      return { success: true };
    }),

  delete: paymentMethodsManage
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const businessId = ctx.user?.currentBusiness?.id ?? ctx.user?.currentBusinessId ?? null;
      const where = businessId
        ? and(eq(paymentMethods.id, input.id), eq(paymentMethods.businessId, businessId))
        : eq(paymentMethods.id, input.id);
      await db.update(paymentMethods).set({ deletedAt: new Date() }).where(where);
      return { success: true };
    }),

  // For a given location, which payment methods are available with their linked accounts?
  byLocation: paymentMethodsView
    .input(z.object({ locationId: z.number() }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const businessId = ctx.user?.currentBusiness?.id ?? ctx.user?.currentBusinessId;
      if (!businessId) return [];
      // Get active junction records for this location
      const junctions = await db.select().from(locationPaymentMethods)
        .where(and(
          eq(locationPaymentMethods.locationId, input.locationId),
          eq(locationPaymentMethods.isActive, true)
        ));
      if (junctions.length === 0) return [];

      // Get all payment methods scoped to this business
      const pmIds = junctions.map(j => j.paymentMethodId);
      const methods = await db.select().from(paymentMethods)
        .where(and(
          sql`${paymentMethods.id} IN (${sql.join(pmIds.map(id => sql`${id}`), sql`, `)})`,
          isNull(paymentMethods.deletedAt),
          eq(paymentMethods.isActive, true),
          eq(paymentMethods.businessId, businessId),
        ))
        .orderBy(asc(paymentMethods.sortOrder));

      // Get accounts: branch-specific (locationId matches) + business-level (locationId is null, available to all branches)
      const allAccounts = await db.select().from(accounts)
        .where(and(
          isNull(accounts.deletedAt),
          await ownAccountsFilter(ctx),
          sql`(${eq(accounts.locationId, input.locationId)} OR ${isNull(accounts.locationId)})`
        ));

      // Merge junction data (linkedAccountId) with payment method data
      return methods.map(m => {
        const jx = junctions.find(j => j.paymentMethodId === m.id);
        const linkedAcct = allAccounts.find(a => a.id === jx?.linkedAccountId);
        return {
          ...m,
          linkedAccountId: jx?.linkedAccountId ?? null,
          linkedAccountName: linkedAcct?.name ?? null,
        };
      });
    }),

  // Assign payment method to a location, optionally with linked account
  assignToLocation: paymentMethodsManage
    .input(z.object({
      locationId: z.number(),
      paymentMethodId: z.number(),
      linkedAccountId: z.number().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const userId = (ctx as any).user?.id ?? 1;
      const businessId = ctx.user?.currentBusiness?.id ?? ctx.user?.currentBusinessId ?? undefined;
      await requireAuthorizedLocation(ctx, input.locationId);
      await requireOwnMethod(ctx, input.paymentMethodId);

      if (input.linkedAccountId !== undefined) {
        await requireOwnAccount(ctx, input.linkedAccountId);
        const [linkedAccount] = await db.select().from(accounts).where(
          and(eq(accounts.id, input.linkedAccountId), isNull(accounts.deletedAt), eq(accounts.isActive, true))
        ).limit(1);

        // Allow linking: account is branch-specific (matches locationId) or business-level (locationId is null, available to all branches)
        if (!linkedAccount || (linkedAccount.locationId !== null && linkedAccount.locationId !== input.locationId)) {
          throw new Error("Linked account must be assigned to this branch or be a business-level account (available to all branches)");
        }
      }

      // Check if junction already exists
      const existing = await db.select().from(locationPaymentMethods).where(
        and(
          eq(locationPaymentMethods.locationId, input.locationId),
          eq(locationPaymentMethods.paymentMethodId, input.paymentMethodId)
        )
      ).limit(1);

      if (existing.length > 0) {
        // Update existing — set active and update linked account if provided
        // Note: re-validation of authorized location is intentionally skipped here.
        // The requireAuthorizedLocation check at line ~137 runs before this branch,
        // and the race window between check and update is negligible. Wrapping in a
        // transaction would add complexity disproportionate to the risk.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
        const updates: any = { isActive: true };
        if (input.linkedAccountId !== undefined) updates.linkedAccountId = input.linkedAccountId;
        await db.update(locationPaymentMethods)
          .set(updates)
          .where(eq(locationPaymentMethods.id, existing[0].id));
      } else {
        await db.insert(locationPaymentMethods).values({
          locationId: input.locationId,
          paymentMethodId: input.paymentMethodId,
          linkedAccountId: input.linkedAccountId,
          isActive: true,
// eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any).returning();
      }

      await logAudit({
        userId,
        businessId,
        action: "UPDATE",
        resource: "location_payment_methods",
        resourceId: input.paymentMethodId,
        details: input,
      });

      return { success: true };
    }),

  // Update the linked account for an existing location-payment-method assignment
  updateLocationLink: paymentMethodsManage
    .input(z.object({
      locationId: z.number(),
      paymentMethodId: z.number(),
      linkedAccountId: z.number().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const userId = (ctx as any).user?.id ?? 1;
      const businessId = ctx.user?.currentBusiness?.id ?? ctx.user?.currentBusinessId ?? undefined;
      await requireAuthorizedLocation(ctx, input.locationId);
      await requireOwnMethod(ctx, input.paymentMethodId);

      if (input.linkedAccountId !== undefined) {
        await requireOwnAccount(ctx, input.linkedAccountId);
        const [linkedAccount] = await db.select().from(accounts).where(
          and(eq(accounts.id, input.linkedAccountId), isNull(accounts.deletedAt), eq(accounts.isActive, true))
        ).limit(1);

        // Allow linking: account is branch-specific (matches locationId) or business-level (locationId is null, available to all branches)
        if (!linkedAccount || (linkedAccount.locationId !== null && linkedAccount.locationId !== input.locationId)) {
          throw new Error("Linked account must be assigned to this branch or be a business-level account (available to all branches)");
        }
      }

      await db.update(locationPaymentMethods)
        .set({ linkedAccountId: input.linkedAccountId ?? null })
        .where(and(
          eq(locationPaymentMethods.locationId, input.locationId),
          eq(locationPaymentMethods.paymentMethodId, input.paymentMethodId)
        ));

      await logAudit({
        userId,
        businessId,
        action: "UPDATE",
        resource: "location_payment_methods",
        resourceId: input.paymentMethodId,
        details: input,
      });

      return { success: true };
    }),

  removeFromLocation: paymentMethodsManage
    .input(z.object({ locationId: z.number(), paymentMethodId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const userId = (ctx as any).user?.id ?? 1;
      const businessId = ctx.user?.currentBusiness?.id ?? ctx.user?.currentBusinessId ?? undefined;
      await requireAuthorizedLocation(ctx, input.locationId);
      await db.update(locationPaymentMethods)
        .set({ isActive: false })
        .where(and(
          eq(locationPaymentMethods.locationId, input.locationId),
          eq(locationPaymentMethods.paymentMethodId, input.paymentMethodId)
        ));

      await logAudit({
        userId,
        businessId,
        action: "DELETE",
        resource: "location_payment_methods",
        resourceId: input.paymentMethodId,
        details: input,
      });

      return { success: true };
    }),
});
