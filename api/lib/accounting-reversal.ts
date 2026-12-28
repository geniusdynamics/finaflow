// ABOUTME: Finds the ledger rows one bill or expense raised and reverses them without deleting history.
// ABOUTME: Rows are held to the business's own accounts, so a number shared with another record never matches.
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";

import { accounts, billPayments, bills, expenses, ledgerEntries, locations } from "@db/schema";
import type { DbClient } from "./account-subscriptions";
import { d } from "./decimal";

export interface LedgerRecord {
  kind: "bill" | "expense";
  id: number;
  businessId: number;
}

type LedgerRow = typeof ledgerEntries.$inferSelect;

const REVERSAL_LABEL = "Reversal: ";
/** Older bill postings may have no description. */
const BILL_LABEL = "Bill: ";

const isReversal = (row: LedgerRow) => row.description?.startsWith(REVERSAL_LABEL) ?? false;
const isBillRow = (row: LedgerRow) => row.description?.startsWith(BILL_LABEL) ?? false;

/**
 * The live rows of one record: its original postings and the reversals that mirror them.
 *
 * ledger_entries names neither the business nor the table of transactionId. Bills, expenses and
 * bill payments number separately, so the type and number alone match unrelated records.
 */
export async function findRecordLedgerRows(db: DbClient, record: LedgerRecord) {
  const ownAccounts = db.select({ id: accounts.id }).from(accounts)
    .leftJoin(locations, eq(accounts.locationId, locations.id))
    .where(or(
      eq(accounts.businessId, record.businessId),
      and(isNull(accounts.businessId), eq(locations.businessId, record.businessId)),
    ));
  const rows: LedgerRow[] = await db.select().from(ledgerEntries).where(and(
    eq(ledgerEntries.transactionId, record.id),
    inArray(ledgerEntries.transactionType, record.kind === "bill" ? ["expense", "bill_payment"] : ["expense"]),
    inArray(ledgerEntries.accountId, ownAccounts),
    isNull(ledgerEntries.deletedAt),
  )).orderBy(asc(ledgerEntries.id));

  const ownBranches = db.select({ id: locations.id }).from(locations).where(eq(locations.businessId, record.businessId));
  const [bill] = await db.select({ number: bills.billNumber }).from(bills)
    .where(and(eq(bills.id, record.id), inArray(bills.locationId, ownBranches))).limit(1);
  const [expense] = await db.select({ number: expenses.expenseNumber, ref: expenses.refNo }).from(expenses)
    .where(and(eq(expenses.id, record.id), inArray(expenses.locationId, ownBranches))).limit(1);
  const [payment] = record.kind === "bill" ? await db.select({ id: billPayments.id }).from(billPayments)
    .innerJoin(bills, eq(bills.id, billPayments.billId))
    .where(and(eq(billPayments.id, record.id), inArray(bills.locationId, ownBranches))).limit(1) : [];

  const ambiguous = () => {
    throw new TRPCError({
      code: "CONFLICT",
      message: "Cannot distinguish ledger entries with this number. Review the original postings before reversing or deleting.",
    });
  };
  const labelledBill = rows.some(isBillRow);
  const originals = rows.filter((row) => {
    if (isReversal(row)) return false;
    if (isBillRow(row)) return record.kind === "bill";
    if (row.transactionType === "bill_payment") {
      if (payment && !labelledBill) ambiguous();
      return !payment;
    }
    // Both bills and expenses have used the expense type. A counterpart in
    // another business does not count. In this business require evidence.
    if (!bill || !expense) return true;
    const matchesExpense = row.refNo && (row.refNo === expense.number || row.refNo === expense.ref);
    if (matchesExpense && row.refNo !== bill.number) return record.kind === "expense";
    return ambiguous();
  });
  // A reversal row copies its original, so that is how the two are paired.
  const unmatched = rows.filter(isReversal);
  const reversals = originals.flatMap((original) => {
    const at = unmatched.findIndex((row) =>
      row.accountId === original.accountId && row.transactionType === original.transactionType &&
      row.amount === original.amount && row.refNo === original.refNo &&
      row.entryDate === original.entryDate && row.entryType !== original.entryType);
    return at < 0 ? [] : unmatched.splice(at, 1);
  });
  return { originals, reversals };
}

export async function reverseRecordLedgerRows(input: {
  db: DbClient;
  record: LedgerRecord;
  userId: number;
  reason: string;
}) {
  const { originals } = await findRecordLedgerRows(input.db, input.record);
  if (originals.length === 0) {
    throw new Error("Only posted records with ledger entries can be reversed.");
  }

  for (const entry of originals) {
    const [account] = await input.db
      .select()
      .from(accounts)
      .where(eq(accounts.id, entry.accountId))
      .limit(1);

    if (!account) {
      continue;
    }

    const amount = d(entry.amount || "0");
    const reversalEntryType = entry.entryType === "debit" ? "credit" : "debit";
    const currentBalance = d(account.currentBalance || "0");
    const newBalance =
      reversalEntryType === "debit"
        ? currentBalance.plus(amount)
        : currentBalance.minus(amount);

    await input.db.insert(ledgerEntries).values({
      accountId: entry.accountId,
      transactionType: entry.transactionType,
      transactionId: input.record.id,
      entryType: reversalEntryType,
      amount: amount.toFixed(2),
      balanceAfter: newBalance.toFixed(2),
      entryDate: entry.entryDate,
      createdBy: input.userId,
      refNo: entry.refNo,
      description: `${REVERSAL_LABEL}${input.reason}`,
    } satisfies typeof ledgerEntries.$inferInsert);

    await input.db
      .update(accounts)
      .set({ currentBalance: newBalance.toFixed(2) })
      .where(eq(accounts.id, entry.accountId));
  }

  return { reversedCount: originals.length };
}
