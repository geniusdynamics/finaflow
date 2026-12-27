import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  createRouter,
  accountManage,
  accountManageOrApiKey,
} from "./middleware";
import { getDb } from "./queries/connection";
import { journalEntries, journalLines, accounts } from "@db/schema";
import { and, asc, eq, isNull, isNotNull } from "drizzle-orm";
import { logAudit } from "./lib/audit";
import { dispatchWebhook } from "./lib/webhook-dispatcher";
import type { JournalLineInput } from "./lib/journal";
import { hasScope } from "./lib/api-scopes";
import { requireCurrentBusiness, requireOwnBusiness } from "./lib/record-scope";
import {
  assertJournalAccounts,
  createJournalEntry,
  getJournalEntryWithLines,
  getJournalEntries,
  postJournalEntry,
  reverseJournalEntry,
  unpostJournalEntry,
} from "./lib/journal";

type Db = ReturnType<typeof getDb>;

async function fetchCoaRows(db: Db, businessId: number) {
  return db
    .select({
      id: accounts.id,
      name: accounts.name,
      accountCode: accounts.accountCode,
      accountType: accounts.accountType,
      accountSubType: accounts.accountSubType,
      description: accounts.description,
      isContra: accounts.isContra,
      isActive: accounts.isActive,
    })
    .from(accounts)
    .where(
      and(
        eq(accounts.businessId, businessId),
        isNull(accounts.deletedAt),
        eq(accounts.isActive, true),
        isNotNull(accounts.accountType),
      ),
    )
    .orderBy(asc(accounts.accountCode), asc(accounts.name));
}

/** The entry, only when it belongs to the caller's current business. */
async function requireOwnEntry(ctx: Parameters<typeof requireOwnBusiness>[0], id: number, businessId: number) {
  await requireOwnBusiness(ctx, businessId);
  const [entry] = await getDb().select().from(journalEntries)
    .where(and(eq(journalEntries.id, id), eq(journalEntries.businessId, businessId), isNull(journalEntries.deletedAt)))
    .limit(1);
  if (!entry) throw new TRPCError({ code: "NOT_FOUND", message: "Journal entry not found" });
  return entry;
}

export const journalRouter = createRouter({
  list: accountManage
    .input(
      z.object({
        businessId: z.number(),
        page: z.number().min(1).default(1),
        pageSize: z.number().min(1).max(100).default(50),
        sourceType: z.string().optional(),
        sourceId: z.number().optional(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        isPosted: z.boolean().optional(),
      })
    )
    .query(async ({ input, ctx }) => {
      await requireOwnBusiness(ctx, input.businessId);
      const result = await getJournalEntries({
        businessId: input.businessId,
        page: input.page,
        pageSize: input.pageSize,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        startDate: input.startDate ? new Date(input.startDate) : undefined,
        endDate: input.endDate ? new Date(input.endDate) : undefined,
        isPosted: input.isPosted,
      });

      return result;
    }),

  getById: accountManage
    .input(
      z.object({
        id: z.number(),
        businessId: z.number(),
      })
    )
    .query(async ({ input, ctx }) => {
      await requireOwnEntry(ctx, input.id, input.businessId);
      return getJournalEntryWithLines(input.id);
    }),

  create: accountManageOrApiKey
    .input(
      z.object({
        businessId: z.number(),
        entryDate: z.string(),
        description: z.string().min(1).max(500),
        reference: z.string().max(100).optional(),
        sourceType: z.string().optional(),
        sourceId: z.number().optional(),
        lines: z
          .array(
            z.object({
              accountId: z.number(),
              debit: z.string().default("0.00"),
              credit: z.string().default("0.00"),
              description: z.string().optional(),
            })
          )
          .min(2),
        postImmediately: z.boolean().default(false),
      })
    )
    .mutation(async ({ input, ctx }) => {
      // A machine key writes only within its own business; a signed-in user only within the current one.
      const businessId = input.businessId;
      if (ctx.apiKey && hasScope(ctx.apiKey.scopes, "journal:write")) {
        if (businessId !== ctx.apiKey.businessId) {
          throw new TRPCError({ code: "FORBIDDEN", message: "API key cannot create journal entries for another business" });
        }
      } else {
        await requireOwnBusiness(ctx, businessId);
      }

      const lines: JournalLineInput[] = input.lines.map((line) => ({
        accountId: line.accountId,
        debit: line.debit,
        credit: line.credit,
        description: line.description,
      }));

      const entry = await createJournalEntry({
        businessId,
        entryDate: input.entryDate,
        description: input.description,
        reference: input.reference,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        lines,
        createdBy: ctx.user?.id ?? null,
        postImmediately: input.postImmediately,
      });

      // ABOUTME: Audit trail for manual journal entries — tracks user, CoA IDs, and account IDs
      await logAudit({
        userId: ctx.user?.id ?? ctx.apiKey?.id ?? null,
        businessId,
        action: "CREATE",
        resource: "journal_entries",
        resourceId: entry.id,
        details: {
          description: input.description,
          lineCount: lines.length,
          accountIds: lines.map((l) => l.accountId),
          postImmediately: input.postImmediately,
          sourceType: input.sourceType || "manual",
          authMethod: ctx.apiKey ? "api_key" : "user",
        },
      });

      void dispatchWebhook(businessId, "journal.created", {
        journalEntryId: entry.id,
        businessId,
        description: input.description,
        reference: input.reference,
      });

      return entry;
    }),

  update: accountManage
    .input(
      z.object({
        id: z.number(),
        businessId: z.number(),
        entryDate: z.string().optional(),
        description: z.string().min(1).max(500).optional(),
        reference: z.string().max(100).optional(),
        lines: z
          .array(
            z.object({
              accountId: z.number(),
              debit: z.string().default("0.00"),
              credit: z.string().default("0.00"),
              description: z.string().optional(),
            })
          )
          .min(2)
          .optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const entry = await requireOwnEntry(ctx, input.id, input.businessId);
      if (entry.isPosted) throw new Error("Cannot edit a posted journal entry");
      if (input.lines) await assertJournalAccounts(input.businessId, input.lines);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const updates: any = {};
      if (input.entryDate) updates.entryDate = input.entryDate;
      if (input.description) updates.description = input.description;
      if (input.reference !== undefined) updates.reference = input.reference;

      // Only the lines may be changing.
      if (Object.keys(updates).length > 0) {
        await db
          .update(journalEntries)
          .set(updates)
          .where(and(eq(journalEntries.id, input.id), eq(journalEntries.businessId, input.businessId)));
      }

      if (input.lines) {
        await db
          .delete(journalLines)
          .where(eq(journalLines.journalEntryId, input.id));

        for (let i = 0; i < input.lines.length; i++) {
          const line = input.lines[i];
          await db.insert(journalLines).values({
            journalEntryId: input.id,
            accountId: line.accountId,
            debit: line.debit || "0.00",
            credit: line.credit || "0.00",
            description: line.description,
            lineNumber: i + 1,
// eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any);
        }
      }

      return { success: true };
    }),

  post: accountManage
    .input(
      z.object({
        id: z.number(),
        businessId: z.number(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      await requireOwnEntry(ctx, input.id, input.businessId);
      await postJournalEntry(input.id, ctx.user.id);
      return { success: true };
    }),

  unpost: accountManage
    .input(
      z.object({
        id: z.number(),
        businessId: z.number(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      await requireOwnEntry(ctx, input.id, input.businessId);
      await unpostJournalEntry(input.id, ctx.user.id);
      return { success: true };
    }),

  reverse: accountManage
    .input(
      z.object({
        id: z.number(),
        businessId: z.number(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      await requireOwnEntry(ctx, input.id, input.businessId);
      const reversal = await reverseJournalEntry(input.id, ctx.user.id);
      return reversal;
    }),

  getBySource: accountManage
    .input(
      z.object({
        businessId: z.number(),
        sourceType: z.string(),
        sourceId: z.number(),
      })
    )
    .query(async ({ input, ctx }) => {
      await requireOwnBusiness(ctx, input.businessId);
      const entries = await getJournalEntries({
        businessId: input.businessId,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
      });

      return entries;
    }),

  /**
   * Returns the active Chart-of-Accounts entries of the current business for the manual journal
   * entry form. Operational accounts (cash/wallet/bank) are left to the transfer module.
   */
  listForJournalEntries: accountManage
    .input(z.object({ businessId: z.number().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const businessId = await requireCurrentBusiness(ctx);
      if (input?.businessId) await requireOwnBusiness(ctx, input.businessId);
      return { accounts: await fetchCoaRows(getDb(), businessId), businessId };
    }),
});
