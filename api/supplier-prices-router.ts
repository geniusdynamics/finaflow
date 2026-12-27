import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, authedQuery, requireAuthorizedBusinessEntity, requireAuthorizedEntity, requireAuthorizedLocation } from "./middleware";
import { requireCurrentBusiness } from "./lib/record-scope";
import { getDb } from "./queries/connection";
import { supplierPriceHistory, priceAlertRules, suppliers, bills } from "@db/schema";
import { eq, and, desc, sql, inArray } from "drizzle-orm";

type Ctx = Parameters<typeof requireCurrentBusiness>[0];

/** Prices and rules carry no business of their own; they follow their supplier. */
async function ownSupplierIds(ctx: Ctx): Promise<number[]> {
  const businessId = await requireCurrentBusiness(ctx);
  const rows = await getDb().select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.businessId, businessId));
  return rows.map((row) => row.id);
}

async function requireOwnRule(ctx: Ctx, id: number) {
  const [rule] = await getDb().select({ id: priceAlertRules.id }).from(priceAlertRules)
    .where(and(eq(priceAlertRules.id, id), inArray(priceAlertRules.supplierId, await ownSupplierIds(ctx)))).limit(1);
  if (!rule) throw new TRPCError({ code: "NOT_FOUND", message: "Price rule not found" });
}

export const supplierPricesRouter = createRouter({
  // Get price history for an item
  history: authedQuery
    .input(z.object({
      itemName: z.string().optional(),
      supplierId: z.number().optional(),
      limit: z.number().default(50),
    }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      if (input.supplierId) await requireAuthorizedBusinessEntity(ctx, suppliers, input.supplierId);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const cond: any[] = [inArray(supplierPriceHistory.supplierId, await ownSupplierIds(ctx))];
      if (input.itemName) cond.push(sql`LOWER(${supplierPriceHistory.itemName}) LIKE LOWER(${"%" + input.itemName + "%"})`);
      if (input.supplierId) cond.push(eq(supplierPriceHistory.supplierId, input.supplierId));
      return db.select().from(supplierPriceHistory).where(and(...cond)).orderBy(desc(supplierPriceHistory.priceDate)).limit(input.limit);
    }),

  // Price trend for a specific item
  trend: authedQuery
    .input(z.object({
      itemName: z.string(),
      supplierId: z.number().optional(),
    }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      if (input.supplierId) await requireAuthorizedBusinessEntity(ctx, suppliers, input.supplierId);
      const cond = [
        sql`LOWER(${supplierPriceHistory.itemName}) = LOWER(${input.itemName})`,
        inArray(supplierPriceHistory.supplierId, await ownSupplierIds(ctx)),
      ];
      if (input.supplierId) cond.push(eq(supplierPriceHistory.supplierId, input.supplierId));

      const history = await db.select().from(supplierPriceHistory).where(and(...cond)).orderBy(desc(supplierPriceHistory.priceDate)).limit(20);

      if (history.length < 2) return { itemName: input.itemName, trend: history, change: null, changePercent: null, averagePrice: null };

      const latest = parseFloat(history[0].unitPrice);
      const oldest = parseFloat(history[history.length - 1].unitPrice);
      const change = latest - oldest;
      const changePercent = oldest > 0 ? (change / oldest) * 100 : 0;
      const avg = history.reduce((s, h) => s + parseFloat(h.unitPrice), 0) / history.length;

      return {
        itemName: input.itemName,
        trend: history,
        change: change.toFixed(2),
        changePercent: changePercent.toFixed(1),
        averagePrice: avg.toFixed(2),
        latestPrice: latest.toFixed(2),
        isIncrease: change > 0,
      };
    }),

  // All items with price changes
  allItems: authedQuery
    .input(z.object({ supplierId: z.number().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const db = getDb();
      if (input?.supplierId) await requireAuthorizedBusinessEntity(ctx, suppliers, input.supplierId);
      const cond = [inArray(supplierPriceHistory.supplierId, await ownSupplierIds(ctx))];
      if (input?.supplierId) cond.push(eq(supplierPriceHistory.supplierId, input.supplierId));

      // Get distinct items
      const items = await db.selectDistinct({
        itemName: supplierPriceHistory.itemName,
        supplierId: supplierPriceHistory.supplierId,
      }).from(supplierPriceHistory).where(and(...cond)).limit(200);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const results: any[] = [];
      for (const item of items) {
        const history = await db.select().from(supplierPriceHistory).where(
          and(eq(supplierPriceHistory.supplierId, item.supplierId!), sql`LOWER(${supplierPriceHistory.itemName}) = LOWER(${item.itemName})`)
        ).orderBy(desc(supplierPriceHistory.priceDate)).limit(10);

        if (history.length >= 2) {
          const latest = parseFloat(history[0].unitPrice);
          const previous = parseFloat(history[1].unitPrice);
          const avg = history.reduce((s, h) => s + parseFloat(h.unitPrice), 0) / history.length;
          const changePercent = previous > 0 ? ((latest - previous) / previous) * 100 : 0;
          const sup = await db.select().from(suppliers).where(eq(suppliers.id, item.supplierId!)).limit(1);

          results.push({
            itemName: item.itemName,
            supplierName: sup[0]?.name ?? "",
            supplierId: item.supplierId!,
            latestPrice: latest.toFixed(2),
            previousPrice: previous.toFixed(2),
            averagePrice: avg.toFixed(2),
            changePercent: changePercent.toFixed(1),
            isIncrease: changePercent > 0,
            purchases: history.length,
          });
        }
      }

      return results.sort((a, b) => Math.abs(parseFloat(b.changePercent)) - Math.abs(parseFloat(a.changePercent)));
    }),

  // Record price when bill item is created (called internally)
  record: authedQuery
    .input(z.object({
      supplierId: z.number(),
      itemName: z.string(),
      unitPrice: z.string(),
      quantity: z.string().optional(),
      billId: z.number().optional(),
      locationId: z.number().optional(),
      priceDate: z.string(),
    }))
    .mutation(async ({ input, ctx }) => {
      await requireAuthorizedBusinessEntity(ctx, suppliers, input.supplierId);
      if (input.billId !== undefined) await requireAuthorizedEntity(ctx, bills, input.billId);
      if (input.locationId !== undefined) await requireAuthorizedLocation(ctx, input.locationId);
      const db = getDb();
      const [result] = await db.insert(supplierPriceHistory).values({
        supplierId: input.supplierId,
        itemName: input.itemName,
        unitPrice: input.unitPrice,
        quantity: input.quantity ?? "1",
        billId: input.billId,
        locationId: input.locationId,
        priceDate: new Date(input.priceDate),
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any).returning();
      return { id: result.id };
    }),

  // Check price alerts (auto-detect significant price changes)
  checkAlerts: authedQuery
    .query(async ({ ctx }) => {
      const db = getDb();
      const rules = await db.select().from(priceAlertRules)
        .where(and(eq(priceAlertRules.isActive, true), inArray(priceAlertRules.supplierId, await ownSupplierIds(ctx))));
      const alerts: { itemName: string; supplierId: number; latestPrice: string; expectedPrice: string; variancePercent: string; message: string }[] = [];

      for (const rule of rules) {
        const latest = await db.select().from(supplierPriceHistory).where(
          and(eq(supplierPriceHistory.supplierId, rule.supplierId!), sql`LOWER(${supplierPriceHistory.itemName}) = LOWER(${rule.itemName})`)
        ).orderBy(desc(supplierPriceHistory.priceDate)).limit(1);

        if (latest.length > 0 && rule.expectedPrice) {
          const currentPrice = parseFloat(latest[0].unitPrice);
          const expected = parseFloat(rule.expectedPrice);
          const varianceThreshold = parseFloat(rule.variancePercent ?? "10");
          const variance = Math.abs(((currentPrice - expected) / expected) * 100);

          if (variance > varianceThreshold) {
            alerts.push({
              itemName: rule.itemName,
              supplierId: rule.supplierId!,
              latestPrice: latest[0].unitPrice,
              expectedPrice: rule.expectedPrice,
              variancePercent: variance.toFixed(1),
              message: `${rule.itemName}: KES ${latest[0].unitPrice} vs expected KES ${rule.expectedPrice} (${variance > 0 ? '+' : ''}${variance.toFixed(1)}%)`,
            });
          }
        }
      }

      return alerts;
    }),

  // Price alert rules CRUD
  listRules: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    return db.select().from(priceAlertRules)
      .where(and(eq(priceAlertRules.isActive, true), inArray(priceAlertRules.supplierId, await ownSupplierIds(ctx))));
  }),

  createRule: authedQuery
    .input(z.object({
      // A rule is owned through its supplier, so one is required.
      supplierId: z.number({ message: "Choose a supplier for this rule" }),
      itemName: z.string(),
      expectedPrice: z.string(),
      variancePercent: z.string().default("10"),
    }))
    .mutation(async ({ input, ctx }) => {
      await requireAuthorizedBusinessEntity(ctx, suppliers, input.supplierId);
      const db = getDb();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const [result] = await db.insert(priceAlertRules).values(input as any).returning();
      return { id: result.id };
    }),

  updateRule: authedQuery
    .input(z.object({ id: z.number(), expectedPrice: z.string().optional(), variancePercent: z.string().optional(), isActive: z.boolean().optional() }))
    .mutation(async ({ input, ctx }) => {
      await requireOwnRule(ctx, input.id);
      const db = getDb();
      const { id, ...data } = input;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      await db.update(priceAlertRules).set(data as any).where(eq(priceAlertRules.id, id));
      return { success: true };
    }),

  deleteRule: authedQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      await requireOwnRule(ctx, input.id);
      const db = getDb();
      await db.delete(priceAlertRules).where(eq(priceAlertRules.id, input.id));
      return { success: true };
    }),
});
