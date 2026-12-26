import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  businesses,
  customerAccounts,
  instanceIdentity,
  users,
} from "@db/schema";
import { getDb } from "../queries/connection";
import { PLAN_MATRIX } from "./subscriptions";

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/);
const name = z.string().trim().min(1).max(255);
const owner = z.object({ id, name, email: z.string().email().max(255) });
const offer = z.object({
  interval: z.enum(["day", "week", "month", "year"]),
  intervalCount: z.number().int().positive().max(1000),
  currency: z
    .string()
    .refine(value => Intl.supportedValuesOf("currency").includes(value)),
  price: z
    .string()
    .regex(/^\d{1,13}(\.\d{1,2})?$/)
    .nullable(),
});
type Catalogue = Record<
  string,
  { label: string; offers: readonly z.input<typeof offer>[] }
>;

function conflict(): never {
  throw new TRPCError({
    code: "CONFLICT",
    message:
      "Inventory requires unambiguous ownership, complete contacts and valid billing data.",
  });
}

export function inventoryOffers(catalogue: Catalogue) {
  const plans: (z.infer<typeof offer> & {
    id: string;
    code: string;
    name: string;
  })[] = [];
  const exclusions: { kind: string; id: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const [key, plan] of Object.entries(catalogue)) {
    if (
      !id.safeParse(key).success ||
      !name.max(200).safeParse(plan.label).success
    )
      conflict();
    if (!plan.offers.length)
      exclusions.push({
        kind: "plan",
        id: key,
        reason: "Custom or unpriced plan",
      });
    for (const option of plan.offers) {
      const result = offer.safeParse(option);
      if (!result.success) conflict();
      const { interval, intervalCount, currency, price } = result.data;
      const code = `${key}:${interval}:${intervalCount}:${currency}`;
      if (!id.safeParse(code).success || seen.has(code)) conflict();
      seen.add(code);
      if (price === null) {
        exclusions.push({
          kind: "plan",
          id: code,
          reason: "No explicit full-period price",
        });
      } else {
        plans.push({
          id: code,
          code,
          name: plan.label,
          interval,
          intervalCount,
          currency,
          price,
        });
      }
    }
  }
  return { plans, exclusions };
}

export async function controllerInventory({
  offset,
  limit,
}: {
  offset: number;
  limit: number;
}) {
  return getDb().transaction(
    async tx => {
      const [identity] = await tx.select().from(instanceIdentity);
      if (!identity) conflict();
      const { installationId } = identity;
      const rows = await tx
        .select({
          ref: customerAccounts.id,
          id: customerAccounts.accountId,
          plan: customerAccounts.plan,
          status: customerAccounts.subscriptionStatus,
          active: customerAccounts.isActive,
          hold: customerAccounts.billingHoldAt,
        })
        .from(customerAccounts)
        .where(isNull(customerAccounts.deletedAt))
        .orderBy(customerAccounts.id);
      const indexed = new Map(
        rows.map(row => [
          row.id,
          {
            ...row,
            invalidOwner: false,
            owners: [] as z.infer<typeof owner>[],
            businesses: [] as { id: string; name: string }[],
          },
        ])
      );
      const contacts = await tx
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          accountId: users.accountId,
          ref: users.accountRefId,
        })
        .from(users)
        .where(
          and(
            isNull(users.deletedAt),
            eq(users.role, "owner"),
            eq(users.isActive, true)
          )
        )
        .orderBy(users.id);
      const refs = new Map(
        Array.from(indexed.values(), account => [account.ref, account])
      );
      const catalogue = inventoryOffers(PLAN_MATRIX);
      const exclude = (kind: string, id: string, reason: string) =>
        catalogue.exclusions.push({ kind, id, reason });
      function accountFor(row: {
        accountId: string | null;
        ref: number | null;
      }) {
        const account =
          row.accountId === null ? undefined : indexed.get(row.accountId);
        if (row.ref === null) return account;
        const numeric = refs.get(row.ref);
        if (row.accountId === null || numeric === account) return numeric;
        return undefined;
      }
      for (const row of contacts) {
        const account = accountFor(row);
        if (!account) continue;
        const parsed = owner.safeParse({
          id: String(row.id),
          name: row.name,
          email: row.email,
        });
        if (!parsed.success) account.invalidOwner = true;
        else account.owners.push(parsed.data);
      }
      const shops = await tx
        .select({
          id: businesses.id,
          name: businesses.name,
          accountId: businesses.accountId,
          ref: businesses.accountRefId,
        })
        .from(businesses)
        .where(isNull(businesses.deletedAt))
        .orderBy(businesses.id);
      for (const row of shops) {
        const account = accountFor(row);
        if (!account || !name.safeParse(row.name).success) {
          exclude(
            "business",
            String(row.id),
            account ? "Invalid business name" : "Unresolved account link"
          );
          continue;
        }
        account.businesses.push({ id: String(row.id), name: row.name });
      }
      const accounts = Array.from(indexed).flatMap(([key, account]) => {
        if (
          !id.safeParse(key).success ||
          account.invalidOwner ||
          account.owners.length !== 1
        ) {
          exclude(
            "account",
            key.trim() ? key : String(account.ref),
            !id.safeParse(key).success
              ? "Invalid account ID"
              : account.invalidOwner
                ? "Invalid owner contact"
                : "No unique active owner"
          );
          return [];
        }
        return [
          {
            id: key,
            planCode: id.safeParse(account.plan).data,
            accessStatus:
              account.hold ||
              !account.active ||
              ["paused", "suspended"].includes(account.status)
                ? "suspended"
                : account.status === "expired"
                  ? "expired"
                  : ["active", "trial"].includes(account.status)
                    ? "active"
                    : "unknown",
            owner: account.owners[0],
            businesses: account.businesses,
          },
        ];
      });
      // Hash the full sorted projection in the same DB snapshot as this page.
      const revision = createHash("sha256")
        .update(
          JSON.stringify({
            installationId,
            rows,
            contacts,
            shops,
            ...catalogue,
          })
        )
        .digest("hex");
      return {
        installationId,
        revision,
        offset,
        total: accounts.length,
        accounts: accounts.slice(offset, offset + limit),
        ...(offset === 0 ? catalogue : { plans: [] }),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" }
  );
}
