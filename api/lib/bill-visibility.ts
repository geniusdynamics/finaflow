// Payroll bills are identified by their originating period, including
// historical periods. Their business column can be null on older records.
import { eq, notExists, type AnyColumn } from "drizzle-orm";
import { bills, payrollPeriods } from "@db/schema";
import { getDb } from "../queries/connection";

function payrollPeriodFor(billId: number | AnyColumn) {
  return getDb().select({ id: payrollPeriods.id }).from(payrollPeriods)
    .where(eq(payrollPeriods.generatedBillId, billId));
}

export function ordinaryBill(billId: AnyColumn = bills.id) {
  return notExists(payrollPeriodFor(billId));
}

export async function isPayrollBill(billId: number) {
  const [period] = await payrollPeriodFor(billId).limit(1);
  return Boolean(period);
}
