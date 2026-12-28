import { z } from "zod";
import { createRouter, billQuery, billAccess, billCreate, billPay, getCurrentBusinessLocationIds, getRolePermissionsWithCache, requireAuthorizedLocation, requireAuthorizedEntity, requireAuthorizedBusinessEntity, PERMISSIONS } from "./middleware";
import { getDb } from "./queries/connection";
import { bills, billPayments, billItems, payrollPeriods, suppliers, accounts, ledgerEntries, recurringBillTemplates, attachments, locations, expenseCategories, debts } from "@db/schema";
import { eq, and, isNull, isNotNull, desc, sql, inArray, notInArray, type SQL } from "drizzle-orm";
import { d } from "./lib/decimal";
import { notFutureDateString } from "./lib/future-date";
import { categoryExpenseAccountId, ensureSystemAccount } from "./lib/accounting-accounts";
import { getExpenseAccountSubType } from "./lib/accounting-maps";
import { findRecordLedgerRows, reverseRecordLedgerRows } from "./lib/accounting-reversal";
import { payBill } from "./lib/bill-payment";
import { requireCurrentBusiness, requireOwnAccount, requireUsableCategory } from "./lib/record-scope";
import { clearNotificationsForBill } from "./lib/notification-clearance";
import { triggerBillPaid } from "./lib/webhook-triggers";
import type { DbClient } from "./lib/account-subscriptions";

/**
 * Remembered items as the caller's own branches billed them, most used first. Payroll bills are
 * left out: their lines are employees and pay, not purchases.
 */
async function rememberedItems(ctx: Parameters<typeof getCurrentBusinessLocationIds>[0], match: SQL, limit: number) {
  const locIds = await getCurrentBusinessLocationIds(ctx);
  if (locIds.length === 0) return [];
  const db = getDb();
  const payrollBills = db.select({ id: payrollPeriods.generatedBillId }).from(payrollPeriods)
    .where(and(inArray(payrollPeriods.locationId, locIds), isNotNull(payrollPeriods.generatedBillId)));
  const used = await db.select({
    name: billItems.itemName,
    latestLineId: sql<number>`MAX(${billItems.id})`.mapWith(Number),
    usageCount: sql<number>`COUNT(*)`.mapWith(Number),
  }).from(billItems)
    .innerJoin(bills, eq(bills.id, billItems.billId))
    .where(and(inArray(bills.locationId, locIds), notInArray(bills.id, payrollBills), isNull(billItems.deletedAt), match))
    .groupBy(billItems.itemName)
    .orderBy(desc(sql`COUNT(*)`), billItems.itemName)
    .limit(limit);
  if (used.length === 0) return [];
  const lines = await db.select({
    id: billItems.id, unitPrice: billItems.unitPrice, categoryId: billItems.categoryId, supplierId: bills.supplierId,
  }).from(billItems)
    .innerJoin(bills, eq(bills.id, billItems.billId))
    .where(inArray(billItems.id, used.map((item) => item.latestLineId)));
  return used.map((item) => {
    const line = lines.find((candidate) => candidate.id === item.latestLineId);
    return {
      id: item.latestLineId,
      name: item.name,
      usageCount: item.usageCount,
      lastUnitPrice: line?.unitPrice ?? null,
      lastCategoryId: line?.categoryId ?? null,
      lastSupplierId: line?.supplierId ?? null,
    };
  });
}

type BillInsert = typeof bills.$inferInsert;
type LedgerEntryInsert = typeof ledgerEntries.$inferInsert;
type AttachmentInsert = typeof attachments.$inferInsert;

const LIABILITY_ACCOUNT_MAP: Record<string, { accountCode: string; description: string }> = {
  rent: { accountCode: "2110", description: "Rent Payable" },
  insurance: { accountCode: "2120", description: "Insurance Premiums Payable" },
  subscription: { accountCode: "2130", description: "Subscriptions Payable" },
  utilities: { accountCode: "2140", description: "Utilities Payable" },
  loan: { accountCode: "2600", description: "Current Loan Payable" },
};

export async function getLiabilityAccountForRecurring(
  businessId: number,
  categoryId?: number,
  customLiabilityAccountId?: number,
  description?: string
): Promise<number | null> {
  const db = getDb();
  
  if (customLiabilityAccountId) {
    const account = await db.select().from(accounts).where(
      and(eq(accounts.id, customLiabilityAccountId), eq(accounts.businessId, businessId), isNull(accounts.deletedAt))
    ).limit(1);
    if (account[0]) return account[0].id;
  }
  
  let accountingClass: string | null = null;
  if (categoryId) {
    const cat = await db.select().from(expenseCategories).where(
      and(eq(expenseCategories.id, categoryId), isNull(expenseCategories.deletedAt))
    ).limit(1);
    accountingClass = cat[0]?.accountingClass || null;
  }
  
  const descLower = (description || "").toLowerCase();
  let targetAccountCode: string | null = null;
  
  if (accountingClass === "admin_expense" || descLower.includes("rent")) {
    targetAccountCode = LIABILITY_ACCOUNT_MAP.rent.accountCode;
  } else if (accountingClass === "admin_expense" || descLower.includes("insurance")) {
    targetAccountCode = LIABILITY_ACCOUNT_MAP.insurance.accountCode;
  } else if (accountingClass === "operating_expense" || descLower.includes("subscription")) {
    targetAccountCode = LIABILITY_ACCOUNT_MAP.subscription.accountCode;
  } else if (accountingClass === "operating_expense" || descLower.includes("utility")) {
    targetAccountCode = LIABILITY_ACCOUNT_MAP.utilities.accountCode;
  } else if (descLower.includes("loan") || descLower.includes("financing")) {
    targetAccountCode = LIABILITY_ACCOUNT_MAP.loan.accountCode;
  }
  
  if (targetAccountCode) {
    const account = await db.select().from(accounts).where(
      and(eq(accounts.accountCode, targetAccountCode), eq(accounts.businessId, businessId), isNull(accounts.deletedAt))
    ).limit(1);
    if (account[0]) return account[0].id;
  }
  
  const apAccount = await db.select().from(accounts).where(
    and(
      eq(accounts.businessId, businessId),
      eq(accounts.accountSubType, "accounts_payable"),
      isNull(accounts.deletedAt)
    )
  ).limit(1);
  
  return apAccount[0]?.id || null;
}

type Ctx = Parameters<typeof requireOwnAccount>[0];

/** Every other record a bill points at must belong to the caller's business too. */
async function requireBillReferences(ctx: Ctx, input: { supplierId?: number; categoryId?: number; liabilityAccountId?: number }) {
  if (input.supplierId) await requireAuthorizedBusinessEntity(ctx, suppliers, input.supplierId);
  if (input.categoryId) await requireUsableCategory(ctx, input.categoryId);
  if (input.liabilityAccountId) await requireOwnAccount(ctx, input.liabilityAccountId);
}

export const billPaymentInputSchema = z.object({
  billId: z.number(),
  paymentMethod: z.enum(["cash", "wallet", "bank_transfer", "card"]),
  amount: z.string(),
  paymentDate: notFutureDateString("Payment date"),
  reference: z.string().optional(),
  notes: z.string().optional(),
  accountId: z.number().optional(),
  liabilityAccountId: z.number().optional(),
});

export const batchBillPaymentInputSchema = z.object({
  billIds: z.array(z.number()),
  paymentMethod: z.enum(["cash", "wallet", "bank_transfer", "card"]),
  paymentDate: notFutureDateString("Payment date"),
  accountId: z.number(),
  reference: z.string().optional(),
});

async function resolveBillCategoryId(db: DbClient, billId: number, supplierId?: number | null) {
  const itemCategories = await db
    .select({ categoryId: billItems.categoryId })
    .from(billItems)
    .where(and(eq(billItems.billId, billId), isNull(billItems.deletedAt), sql`${billItems.categoryId} IS NOT NULL`));

  const distinctCategoryIds = [...new Set(itemCategories.map((item) => item.categoryId).filter((value): value is number => value !== null))];

  if (distinctCategoryIds.length === 1) {
    return distinctCategoryIds[0];
  }

  if (distinctCategoryIds.length > 1) {
    const categories = await db
      .select({ id: expenseCategories.id, name: expenseCategories.name })
      .from(expenseCategories)
      .where(inArray(expenseCategories.id, distinctCategoryIds as number[]));
    const categoryNames = categories.map((c) => `${c.name}`).join(", ");
    throw new Error(
      `Bill line items have conflicting categories: ${categoryNames}. ` +
      `Please assign a single top-level category to the bill to resolve this conflict.`
    );
  }

  const [bill] = await db.select().from(bills).where(eq(bills.id, billId)).limit(1);
  if (bill?.categoryId) {
    return bill.categoryId;
  }

  if (supplierId) {
    const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, supplierId)).limit(1);
    if (supplier?.autoCategoryId) {
      return supplier.autoCategoryId;
    }
  }

  return null;
}

export const billsRouter = createRouter({
  list: billAccess
    .input(z.object({ locationId: z.number().optional(), status: z.enum(["pending", "partial", "paid", "overdue", "cancelled"]).optional(), supplierId: z.number().optional(), page: z.number().default(1), pageSize: z.number().default(50) }).optional())
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const user = ctx.user;
      if (!user) throw new Error("Authentication required");
      const conditions = [isNull(bills.deletedAt)];
      if (input?.locationId) {
        await requireAuthorizedLocation(ctx, input.locationId);
        conditions.push(eq(bills.locationId, input.locationId));
      } else {
        const locIds = await getCurrentBusinessLocationIds(ctx);
        if (locIds.length === 0) return [];
        conditions.push(sql`${bills.locationId} IN (${sql.join(locIds.map(id => sql`${id}`), sql`, `)})`);
      }
      if (input?.status) conditions.push(eq(bills.status, input.status));
      if (input?.supplierId) conditions.push(eq(bills.supplierId, input.supplierId));

      // Users who can create/pay but cannot view all bills are restricted to their own records.
      const effectivePerms = getRolePermissionsWithCache(user.role);
      if (!effectivePerms.includes(PERMISSIONS.BILLS_VIEW)) {
        conditions.push(eq(bills.enteredBy, user.id));
      }

      const page = input?.page ?? 1;
      const pageSize = input?.pageSize ?? 50;
      const offset = (page - 1) * pageSize;
      return db.select().from(bills).where(and(...conditions)).orderBy(desc(bills.dueDate)).limit(pageSize).offset(offset);
    }),

  create: billCreate
    .input(z.object({
      locationId: z.number(), supplierId: z.number().optional(),
      billNumber: z.string().optional(), description: z.string().min(1),
      amount: z.string(), issueDate: z.string(), dueDate: z.string(),
      categoryId: z.number().optional(),
      liabilityAccountId: z.number().optional(),
      attachments: z.array(z.object({ imageData: z.string(), mimeType: z.string().default("image/jpeg"), caption: z.string().optional() })).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      let billNumber = input.billNumber;
      let billId = 0;
      const enteredBy = ctx.user?.id ?? 1;

      await requireAuthorizedLocation(ctx, input.locationId);
      await requireBillReferences(ctx, input);

      const [location] = await db.select().from(locations).where(eq(locations.id, input.locationId)).limit(1);
      if (!location) {
        throw new Error("Location not found");
      }
      const businessId = location.businessId!;

      await db.transaction(async (tx) => {
        if (!billNumber) {
          const nextNum = location.nextBillNumber ?? 1;
          billNumber = `BILL-${String(nextNum).padStart(4, "0")}`;
          await tx.update(locations).set({ nextBillNumber: nextNum + 1 }).where(eq(locations.id, input.locationId));
        }

        const [result] = await tx.insert(bills).values({
          locationId: input.locationId,
          businessId,
          supplierId: input.supplierId,
          categoryId: input.categoryId,
          billNumber, description: input.description,
          amount: input.amount, balanceDue: input.amount,
          issueDate: input.issueDate, dueDate: input.dueDate,
          enteredBy,
        } as BillInsert).returning();
        billId = result.id;

        if (input.attachments && input.attachments.length > 0) {
          for (const att of input.attachments) {
            await tx.insert(attachments).values({
              recordType: "bill", recordId: billId,
              imageData: att.imageData, mimeType: att.mimeType, caption: att.caption,
            } as AttachmentInsert).returning();
          }
        }

        if (input.supplierId) {
          const sup = await tx.select().from(suppliers).where(eq(suppliers.id, input.supplierId)).limit(1);
          if (sup[0]) {
            const newBal = d(sup[0].currentBalance).plus(d(input.amount));
            const newBilled = d(sup[0].totalBilled).plus(d(input.amount));
            await tx.update(suppliers).set({ currentBalance: newBal.toFixed(2), totalBilled: newBilled.toFixed(2) }).where(eq(suppliers.id, input.supplierId));
          }
        }

        const supplier = input.supplierId
          ? await tx.select().from(suppliers).where(eq(suppliers.id, input.supplierId)).limit(1)
          : [];
        const resolvedCategoryId = input.categoryId ?? supplier[0]?.autoCategoryId ?? null;
        const expenseCategory = resolvedCategoryId
          ? await tx.select().from(expenseCategories).where(eq(expenseCategories.id, resolvedCategoryId)).limit(1)
          : [];

        let expenseAccountId: number | undefined;
        if (expenseCategory[0]?.defaultAccountId) {
          expenseAccountId = await categoryExpenseAccountId(tx, businessId, { ...expenseCategory[0], defaultAccountId: expenseCategory[0].defaultAccountId });
        } else if (resolvedCategoryId) {
          const accountingClass = expenseCategory[0]?.accountingClass || "operating_expense";
          expenseAccountId = (await ensureSystemAccount({
            businessId,
            accountType: "expense",
            accountSubType: getExpenseAccountSubType(accountingClass),
            name: expenseCategory[0]?.name || input.description,
          })).id;
        }

        const liabilityAcctId = input.liabilityAccountId
          ?? (await ensureSystemAccount({
            businessId,
            accountType: "liability",
            accountSubType: "accounts_payable",
            name: "Accounts Payable",
          })).id;
        const [apAccount] = await tx
          .select()
          .from(accounts)
          .where(and(eq(accounts.id, liabilityAcctId), isNull(accounts.deletedAt)))
          .limit(1);

        if (expenseAccountId && apAccount) {
          const issueDateStr = new Date(input.issueDate).toISOString().split("T")[0];
          const [expenseAccount] = await tx.select().from(accounts).where(eq(accounts.id, expenseAccountId)).limit(1);
          const expenseNewBal = d(expenseAccount?.currentBalance || "0").plus(d(input.amount));
          const apNewBal = d(apAccount.currentBalance || "0").plus(d(input.amount));

          await tx.insert(ledgerEntries).values({
            accountId: expenseAccountId,
            transactionType: "expense",
            transactionId: billId,
            entryType: "debit",
            amount: input.amount,
            balanceAfter: expenseNewBal.toFixed(2),
            entryDate: issueDateStr,
            createdBy: enteredBy,
            description: `Bill: ${input.description}`,
          } as LedgerEntryInsert).returning();
          await tx.update(accounts).set({ currentBalance: expenseNewBal.toFixed(2) }).where(eq(accounts.id, expenseAccountId));

          await tx.insert(ledgerEntries).values({
            accountId: apAccount.id,
            transactionType: "bill_payment",
            transactionId: billId,
            entryType: "credit",
            amount: input.amount,
            balanceAfter: apNewBal.toFixed(2),
            entryDate: issueDateStr,
            createdBy: enteredBy,
            description: `Bill: ${input.description}`,
          } as LedgerEntryInsert).returning();
          await tx.update(accounts).set({ currentBalance: apNewBal.toFixed(2) }).where(eq(accounts.id, apAccount.id));
        }
      });

      return { id: billId, billNumber, success: true };
    }),

  recordPayment: billPay
    .input(billPaymentInputSchema)
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const enteredBy = (ctx as any).user?.id ?? 1;

      const bill = await requireAuthorizedEntity(ctx, bills, input.billId);
      await requireBillReferences(ctx, { liabilityAccountId: input.liabilityAccountId });

      if (input.accountId) {
        const acct = await requireAuthorizedEntity(ctx, accounts, input.accountId);
        if (acct.locationId !== bill.locationId) {
          throw new Error("Account must belong to the same location as the bill");
        }
      }

      const resolvedCategoryId = await resolveBillCategoryId(db, input.billId, bill.supplierId);
      if (!resolvedCategoryId) {
        throw new Error("No category is defined for this bill. Kindly define one before processing payment.");
      }

      const result = await db.transaction(async (tx) => {
        const payResult = await payBill({
          db: tx,
          billId: input.billId,
          paymentMethod: input.paymentMethod,
          amount: input.amount,
          paymentDate: input.paymentDate,
          reference: input.reference,
          notes: input.notes,
          accountId: input.accountId,
          liabilityAccountId: input.liabilityAccountId,
          categoryId: resolvedCategoryId,
          enteredBy,
          businessId: bill.businessId!,
          locationId: bill.locationId!,
          supplierId: bill.supplierId,
          billNumber: bill.billNumber,
          description: bill.description,
        });

        // If this bill is linked to a debt, recompute the debt's paidAmount and status
        // from the sum of all linked bills' amountPaid. This keeps the loan balance in sync
        // with the bill payment system that already handles loan reduction via payBill.
        if (bill.debtId) {
          const linkedBills = await tx
            .select({ amountPaid: bills.amountPaid })
            .from(bills)
            .where(and(eq(bills.debtId, bill.debtId), isNull(bills.deletedAt)));
          const totalPaid = linkedBills.reduce((sum, b) => sum.plus(d(b.amountPaid || "0")), d(0));

          const [debt] = await tx.select().from(debts).where(eq(debts.id, bill.debtId)).limit(1);
          if (debt) {
            const totalAmount = d(debt.totalAmount || "0");
            const isFullyPaid = totalPaid.gte(totalAmount);
            await tx.update(debts).set({
              paidAmount: totalPaid.toFixed(2),
              status: isFullyPaid ? "paid" : debt.status === "paid" ? "active" : debt.status,
            }).where(eq(debts.id, bill.debtId));
          }
        }

        // Automatic notification clearance: archive any active bill-typed
        // notifications for this user + bill, so the panel updates the moment
        // the payment commits. Atomic with the rest of the transaction.
        await clearNotificationsForBill(tx, { userId: enteredBy, billId: input.billId });

        return payResult;
      });

      void triggerBillPaid(bill.businessId!, {
        billId: input.billId,
        amount: input.amount,
        paymentId: result.paymentId,
        externalId: bill.externalId ?? null,
        externalSystem: bill.externalSystem ?? null,
        expenseId: result.expenseId,
      });

      return { id: result.paymentId, newBalanceDue: result.newBalanceDue, status: result.status, success: true };
    }),

  // Pay several bills in one run, each with its own amount.
  recordPayments: billPay
    .input(z.object({
      payments: z.array(z.object({ billId: z.number(), amount: z.string() })).min(1),
      paymentMethod: z.enum(["cash", "wallet", "bank_transfer", "card"]),
      paymentDate: notFutureDateString("Payment date"),
      reference: z.string().optional(),
      accountId: z.number().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const enteredBy = (ctx as any).user?.id ?? 1;

      let accountLocationId: number | null = null;
      if (input.accountId) {
        const acct = await requireAuthorizedEntity(ctx, accounts, input.accountId);
        accountLocationId = acct.locationId;
      }

      const prepared: Array<{ bill: typeof bills.$inferSelect; amount: string; categoryId: number }> = [];
      for (const payment of input.payments) {
        if (!d(payment.amount).gt(0)) {
          throw new Error("Every selected bill needs an amount greater than zero");
        }
        const bill = await requireAuthorizedEntity(ctx, bills, payment.billId) as typeof bills.$inferSelect;
        if (accountLocationId !== null && bill.locationId !== accountLocationId) {
          throw new Error("The funding account must belong to the same location as every bill");
        }
        const categoryId = await resolveBillCategoryId(db, payment.billId, bill.supplierId);
        if (!categoryId) {
          throw new Error(`No category is defined for "${bill.description}". Define one before paying.`);
        }
        prepared.push({ bill, amount: payment.amount, categoryId });
      }

      const results = await db.transaction(async (tx) => {
        const out: Array<{ billId: number; paymentId: number; newBalanceDue: string; status: string }> = [];
        for (const { bill, amount, categoryId } of prepared) {
          const payResult = await payBill({
            db: tx,
            billId: bill.id,
            paymentMethod: input.paymentMethod,
            amount,
            paymentDate: input.paymentDate,
            reference: input.reference,
            accountId: input.accountId,
            categoryId,
            enteredBy,
            businessId: bill.businessId!,
            locationId: bill.locationId!,
            supplierId: bill.supplierId,
            billNumber: bill.billNumber,
            description: bill.description,
          });

          if (bill.debtId) {
            const linkedBills = await tx
              .select({ amountPaid: bills.amountPaid })
              .from(bills)
              .where(and(eq(bills.debtId, bill.debtId), isNull(bills.deletedAt)));
            const totalPaid = linkedBills.reduce((sum, b) => sum.plus(d(b.amountPaid || "0")), d(0));
            const [debt] = await tx.select().from(debts).where(eq(debts.id, bill.debtId)).limit(1);
            if (debt) {
              const isFullyPaid = totalPaid.gte(d(debt.totalAmount || "0"));
              await tx.update(debts).set({
                paidAmount: totalPaid.toFixed(2),
                status: isFullyPaid ? "paid" : debt.status === "paid" ? "active" : debt.status,
              }).where(eq(debts.id, bill.debtId));
            }
          }

          await clearNotificationsForBill(tx, { userId: enteredBy, billId: bill.id });
          out.push({ billId: bill.id, paymentId: payResult.paymentId, newBalanceDue: payResult.newBalanceDue, status: payResult.status });
        }
        return out;
      });

      for (const { bill, amount } of prepared) {
        const result = results.find((r) => r.billId === bill.id);
        if (!result) continue;
        void triggerBillPaid(bill.businessId!, {
          billId: bill.id,
          amount,
          paymentId: result.paymentId,
          externalId: bill.externalId ?? null,
          externalSystem: bill.externalSystem ?? null,
          expenseId: undefined,
        });
      }

      return { payments: results, success: true };
    }),

  delete: billCreate
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const bill = await requireAuthorizedEntity(ctx, bills, input.id);
      const businessId = await requireCurrentBusiness(ctx);
      const { originals, reversals } = await findRecordLedgerRows(db, { kind: "bill", id: input.id, businessId });
      if (originals.length > 0 && !bill.reversedAt) {
        throw new Error("Posted bills cannot be deleted. Reverse the posted entry instead.");
      }
      const ledgerIds = [...originals, ...reversals].map((entry) => entry.id);

      await db.transaction(async (tx) => {
        if (ledgerIds.length > 0) {
          await tx.update(ledgerEntries).set({ deletedAt: new Date() }).where(inArray(ledgerEntries.id, ledgerIds));
        }
        await tx
          .update(billItems)
          .set({ deletedAt: new Date() })
          .where(eq(billItems.billId, input.id));
        await tx.update(bills).set({ deletedAt: new Date() }).where(eq(bills.id, input.id));
      });
      return { success: true };
    }),

  reverse: billCreate
    .input(z.object({ id: z.number(), reason: z.string().min(1).max(255) }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const bill = await requireAuthorizedEntity(ctx, bills, input.id);

      const businessId = await requireCurrentBusiness(ctx);
      if (bill.reversedAt) {
        throw new Error("This bill has already been reversed.");
      }

      const existingPayments = await db
        .select({ id: billPayments.id })
        .from(billPayments)
        .where(and(eq(billPayments.billId, input.id), isNull(billPayments.deletedAt)))
        .limit(1);

      if (existingPayments[0]) {
        throw new Error("Bills with recorded payments must be corrected from the payment history before reversal.");
      }

      await db.transaction(async (tx) => {
await reverseRecordLedgerRows({
          db: tx,
          record: { kind: "bill", id: input.id, businessId },
// eslint-disable-next-line @typescript-eslint/no-explicit-any
          userId: (ctx as any).user?.id ?? 1,
          reason: input.reason,
        });

        await tx
          .update(bills)
          .set({
            reversedAt: new Date(),
// eslint-disable-next-line @typescript-eslint/no-explicit-any
            reversedBy: (ctx as any).user?.id ?? 1,
            status: "cancelled",
            balanceDue: "0.00",
          })
          .where(eq(bills.id, input.id));
      });

      return { success: true };
    }),

  getItems: billQuery
    .input(z.object({ billId: z.number() }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      await requireAuthorizedEntity(ctx, bills, input.billId);
      return db.select().from(billItems).where(and(eq(billItems.billId, input.billId), isNull(billItems.deletedAt)));
    }),

  addItem: billCreate
    .input(z.object({ billId: z.number(), itemName: z.string().min(1), quantity: z.string(), unitPrice: z.string(), totalPrice: z.string(), categoryId: z.number().optional(), notes: z.string().optional() }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      await requireAuthorizedEntity(ctx, bills, input.billId);
      await requireBillReferences(ctx, { categoryId: input.categoryId });
      const [result] = await db.insert(billItems).values({
        billId: input.billId, itemName: input.itemName,
        quantity: input.quantity, unitPrice: input.unitPrice,
        totalPrice: input.totalPrice, categoryId: input.categoryId, notes: input.notes,
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any).returning();

      return { id: result.id, success: true };
    }),

  deleteItem: billCreate
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const items = await db.select().from(billItems).where(eq(billItems.id, input.id)).limit(1);
      if (items.length > 0) {
        await requireAuthorizedEntity(ctx, bills, Number(items[0].billId));
      }
      await db.update(billItems).set({ deletedAt: new Date() }).where(eq(billItems.id, input.id));
      return { success: true };
    }),

  searchMasterItems: billQuery
    .input(z.object({ query: z.string().min(1) }))
    .query(async ({ input, ctx }) =>
      rememberedItems(ctx, sql`LOWER(${billItems.itemName}) LIKE LOWER(${"%" + input.query + "%"})`, 10)),

  getMasterItem: billQuery
    .input(z.object({ name: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const [item] = await rememberedItems(ctx, eq(billItems.itemName, input.name), 1);
      return item ?? null;
    }),

  listRecurring: billQuery
    .input(z.object({ locationId: z.number().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const conditions = [isNull(recurringBillTemplates.deletedAt), eq(recurringBillTemplates.isActive, true)];
      if (input?.locationId) {
        await requireAuthorizedLocation(ctx, input.locationId);
        conditions.push(eq(recurringBillTemplates.locationId, input.locationId));
      } else {
        const locIds = await getCurrentBusinessLocationIds(ctx);
        if (locIds.length === 0) return [];
        conditions.push(sql`${recurringBillTemplates.locationId} IN (${sql.join(locIds.map(id => sql`${id}`), sql`, `)})`);
      }
      return db.select().from(recurringBillTemplates).where(and(...conditions)).orderBy(desc(recurringBillTemplates.createdAt));
    }),

  createRecurring: billCreate
    .input(z.object({ 
      locationId: z.number(), 
      supplierId: z.number().optional(), 
      categoryId: z.number().optional(),
      description: z.string().min(1), 
      amount: z.string(), 
      frequency: z.enum(["daily", "weekly", "monthly", "quarterly", "annually"]), 
      nextDueDate: z.string(), 
      liabilityAccountId: z.number().optional(),
      attachments: z.array(z.object({ imageData: z.string(), mimeType: z.string().default("image/jpeg"), caption: z.string().optional() })).optional() 
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      await requireAuthorizedLocation(ctx, input.locationId);
      await requireBillReferences(ctx, input);
      
      const loc = await db.select().from(locations).where(eq(locations.id, input.locationId)).limit(1);
      const businessId = loc[0]?.businessId;
      
      const [result] = await db.insert(recurringBillTemplates).values({
        locationId: input.locationId, 
        businessId,
        supplierId: input.supplierId,
        categoryId: input.categoryId,
        liabilityAccountId: input.liabilityAccountId,
        description: input.description, 
        amount: input.amount, 
        frequency: input.frequency,
        nextDueDate: new Date(input.nextDueDate),
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any).returning();
      return { id: result.id, success: true };
    }),

  updateRecurring: billCreate
    .input(z.object({ 
      id: z.number(),
      categoryId: z.number().optional(),
      description: z.string().min(1).optional(), 
      amount: z.string().optional(), 
      frequency: z.enum(["daily", "weekly", "monthly", "quarterly", "annually"]).optional(), 
      nextDueDate: z.string().optional(), 
      liabilityAccountId: z.number().optional(),
      isActive: z.boolean().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      await requireAuthorizedEntity(ctx, recurringBillTemplates, input.id);
      await requireBillReferences(ctx, input);
      const { id, ...updates } = input;
      await db.update(recurringBillTemplates).set({
// eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...updates as any,
        nextDueDate: updates.nextDueDate ? new Date(updates.nextDueDate) : undefined,
      }).where(eq(recurringBillTemplates.id, id));
      return { success: true };
    }),

  deleteRecurring: billCreate
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      await requireAuthorizedEntity(ctx, recurringBillTemplates, input.id);
      await db.update(recurringBillTemplates).set({ deletedAt: new Date() }).where(eq(recurringBillTemplates.id, input.id));
      return { success: true };
    }),

  getPayments: billQuery
    .input(z.object({ billId: z.number() }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      await requireAuthorizedEntity(ctx, bills, input.billId);
      return db.select().from(billPayments).where(eq(billPayments.billId, input.billId)).orderBy(desc(billPayments.paymentDate));
    }),

  getSupplierSummary: billQuery
    .input(z.object({ supplierId: z.number() }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      await requireAuthorizedEntity(ctx, suppliers, input.supplierId);
      const allBills = await db.select().from(bills).where(and(eq(bills.supplierId, input.supplierId), isNull(bills.deletedAt)));
      const supplier = await db.select().from(suppliers).where(eq(suppliers.id, input.supplierId)).limit(1);
      return { bills: allBills, supplier: supplier[0] };
    }),
});
