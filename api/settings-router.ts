import { z } from "zod";
import { createRouter, authedQuery, settingsManage, requireBusinessPermission, PERMISSIONS } from "./middleware";
import { assertBusinessMember, type Caller } from "./lib/tenant-scope";
import { getDb } from "./queries/connection";
import { appSettings } from "@db/schema";
import { eq, and, inArray } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
// Screen preferences a business owns. Platform settings (mail, bridge) have no
// business and are only reachable through the admin routes.
const BUSINESS_SETTING_KEYS = [
  "defaultCurrency",
  "enforceLocationAssignment",
  "feedbackEnabled",
  "multiBusiness",
  "multiCurrency",
  "photosBills",
  "photosDailySales",
  "photosExpenses",
  "subscriptions_default_notify_days",
];

function assertBusinessSettingKey(key: string) {
  if (!BUSINESS_SETTING_KEYS.includes(key)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "This setting is not available here." });
  }
}

/** The named business, else the current one; only with an active membership. */
async function settingsBusiness(user: Caller, businessId?: number): Promise<number | null> {
  const target = businessId ?? user.currentBusiness?.id ?? user.currentBusinessId;
  if (!target) return null;
  await assertBusinessMember(user, target);
  return target;
}

export const settingsRouter = createRouter({
  get: authedQuery
    .input(z.object({ key: z.string(), businessId: z.number().optional() }))
    .query(async ({ input, ctx }) => {
      assertBusinessSettingKey(input.key);
      const businessId = await settingsBusiness(ctx.user!, input.businessId);
      if (!businessId) return null;
      const rows = await getDb().select().from(appSettings)
        .where(and(eq(appSettings.key, input.key), eq(appSettings.businessId, businessId))).limit(1);
      return rows[0]?.value ?? null;
    }),

  set: settingsManage
    .input(z.object({
      key: z.string(),
      value: z.string().max(1000),
      businessId: z.number().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      assertBusinessSettingKey(input.key);
      const businessId = input.businessId ?? ctx.user!.currentBusiness?.id ?? ctx.user!.currentBusinessId;
      if (!businessId) throw new TRPCError({ code: "FORBIDDEN", message: "No active business" });
      await requireBusinessPermission(ctx.user!, businessId, PERMISSIONS.SETTINGS_MANAGE);
      const db = getDb();
      const existing = await db.select().from(appSettings)
        .where(and(eq(appSettings.key, input.key), eq(appSettings.businessId, businessId))).limit(1);
      if (existing.length > 0) {
        await db.update(appSettings).set({ value: input.value }).where(eq(appSettings.id, existing[0].id));
      } else {
        await db.insert(appSettings).values({ key: input.key, value: input.value, businessId });
      }
      return { success: true };
    }),

  list: authedQuery
    .input(z.object({ businessId: z.number().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const map: Record<string, string> = {};
      const businessId = await settingsBusiness(ctx.user!, input?.businessId);
      if (!businessId) return map;
      const rows = await getDb().select().from(appSettings)
        .where(and(eq(appSettings.businessId, businessId), inArray(appSettings.key, BUSINESS_SETTING_KEYS)));
      for (const r of rows) map[r.key] = r.value ?? "";
      return map;
    }),
});
