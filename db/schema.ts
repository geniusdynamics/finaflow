// ABOUTME: Defines the PostgreSQL schema and typed Drizzle table models used by the API.
// ABOUTME: Keeps database structure, constraints, and inferred TypeScript types in one shared module.
import { sql } from "drizzle-orm";
import {
  pgTable,
  check,
  uuid,
  pgEnum,
  serial,
  bigint,
  varchar,
  text,
  timestamp,
  numeric,
  date,
  boolean,
  integer,
  json,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const roleEnum = pgEnum("role", ["owner", "admin", "manager", "employee", "viewer"]);
export const userTypeEnum = pgEnum("user_type", ["standard", "partner"]);
export const typeEnum = pgEnum("type", ["cash", "mpesa", "bank_account", "wallet"]);
export const transactionTypeEnum = pgEnum("transactionType", [
    "sale", "expense", "bill_payment", "supplier_payment",
    "payroll", "advance", "transfer", "opening_balance", "mpesa_topup",
    "drawing", "deposit", "journal", "depreciation", "asset_disposal",
    "loan_origination", "loan_disbursement",
  ]);
export const entryTypeEnum = pgEnum("entryType", ["debit", "credit"]);
export const paymentMethodEnum = pgEnum("paymentMethod", ["cash", "mpesa", "bank_transfer", "wallet"]);
export const statusEnum = pgEnum("status", ["open", "resolved", "partial"]);
export const frequencyEnum = pgEnum("frequency", ["daily", "weekly", "monthly", "quarterly", "annually"]);
export const salaryTypeEnum = pgEnum("salaryType", ["monthly", "weekly", "daily", "hourly"]);
export const txnTypeEnum = pgEnum("txnType", ["topup", "expense", "transfer", "bank_transfer", "airtime", "utility", "withdrawal"]);
export const actionEnum = pgEnum("action", ["CREATE", "UPDATE", "DELETE", "RESTORE", "LOGIN", "LOGOUT", "DOWNLOAD"]);
export const severityEnum = pgEnum("severity", ["info", "warning", "critical"]);
export const paymentMethod2Enum = pgEnum("paymentMethod2", ["cash", "mpesa", "bank_transfer", "card", "wallet"]);
export const billStatusEnum = pgEnum("billStatus", ["pending", "partial", "paid", "overdue", "cancelled"]);
export const subscriptionCycleEnum = pgEnum("subscription_cycle", ["day", "week", "month", "year"]);
export const subscriptionStatusEnum = pgEnum("subscription_status", ["active", "paused", "cancelled", "expired"]);
export const subscriptionPostingEnum = pgEnum("subscription_posting", ["none", "expense", "bill"]);
export const payrollStatusEnum = pgEnum("payrollStatus", ["open", "processing", "paid", "cancelled"]);
export const advanceStatusEnum = pgEnum("advanceStatus", ["pending", "approved", "partially_repaid", "repaid", "cancelled"]);
// Per-entry settlement state so payroll can be paid in parts or per person.
export const payrollPaymentStatusEnum = pgEnum("payroll_payment_status", ["unpaid", "partial", "paid"]);
export const leadStatusEnum = pgEnum("leadStatus", ["new", "contacted", "converted", "declined"]);
export const leadCommissionStatusEnum = pgEnum("lead_commission_status", ["pending", "eligible", "info_only", "ineligible"]);
export const orderStatusEnum = pgEnum("orderStatus", ["draft", "sent", "delivered", "billed", "cancelled"]);
export const allocationRightsEnum = pgEnum("allocation_rights", ["view_only", "create_view", "manage"]);
export const allocationInviteStatusEnum = pgEnum("allocation_invite_status", ["active", "consumed", "revoked", "expired"]);
export const partnerAllocationStatusEnum = pgEnum("partner_allocation_status", ["active", "revoked"]);

// Email logging enum
export const emailLogTypeEnum = pgEnum("email_log_type", [
  "welcome",
  "new_signup_notification",
  "password_reset",
  "password_changed",
  "owner_broadcast",
  "smtp_test",
  "lead_invitation",
  "subscription_due_digest",
]);
export const emailStatusEnum = pgEnum("email_status", ["pending", "sent", "failed", "skipped"]);

// Owner broadcast channel enum
export const broadcastChannelEnum = pgEnum("broadcast_channel", ["email", "notification", "banner"]);

// Budget model enums
export const budgetPeriodEnum = pgEnum("budget_period", ["monthly", "quarterly", "half-yearly", "annual"]);
export const budgetPlanStatusEnum = pgEnum("budget_plan_status", ["draft", "active", "locked", "archived"]);

export type BudgetPeriod = typeof budgetPeriodEnum.enumValues[number];
export type BudgetPlanStatus = typeof budgetPlanStatusEnum.enumValues[number];

// Accounting enums for Chart of Accounts and Financial Reporting
export const accountTypeEnum = pgEnum("accountType", [
  "asset", "liability", "equity", "revenue", "expense"
]);

export const accountSubTypeEnum = pgEnum("accountSubType", [
  // Assets
  "cash", "bank", "accounts_receivable", "inventory", "prepaid_expense",
  "fixed_asset", "accumulated_depreciation", "intangible_asset", "other_asset",
  // Liabilities
  "accounts_payable", "accrued_expense", "current_loan", "long_term_loan",
  // Equity
  "capital", "retained_earnings", "drawings", "current_year_earnings",
  // Revenue
  "sales_revenue", "service_revenue", "subscription_revenue", "other_income",
  // Expenses
  "cogs", "operating_expense", "admin_expense", "marketing_expense", "depreciation_expense",
  "bank_charges"
]);

export const itemTypeEnum = pgEnum("itemType", [
  "inventory", "fixed_asset", "service", "non_inventory"
]);

export const depreciationMethodEnum = pgEnum("depreciationMethod", [
  "straight_line", "declining_balance"
]);

export const accountingClassEnum = pgEnum("accountingClass", [
  "cogs", "operating_expense", "admin_expense", "marketing", "depreciation", "other"
]);

export const revenueCategoryTypeEnum = pgEnum("revenueCategoryType", [
  "product_sales", "service_revenue", "subscription", "membership", "other"
]);

// Type exports for accounting enums
export type AccountType = typeof accountTypeEnum.enumValues[number];
export type AccountSubType = typeof accountSubTypeEnum.enumValues[number];
export type ItemType = typeof itemTypeEnum.enumValues[number];
export type DepreciationMethod = typeof depreciationMethodEnum.enumValues[number];
export type AccountingClass = typeof accountingClassEnum.enumValues[number];
export type RevenueCategoryType = typeof revenueCategoryTypeEnum.enumValues[number];

export const subscriptionJobSchedule = pgTable("subscription_job_schedule", {
  job: text("job").primaryKey(),
  schedule: text("schedule").notNull(),
  nextDue: timestamp("next_due", { withTimezone: true }).notNull(),
  retrying: boolean("retrying").default(false).notNull(),
});

export const instanceIdentity = pgTable("instance_identity", {
  singleton: boolean("singleton").primaryKey().default(true),
  installationId: uuid("installation_id").defaultRandom().notNull(),
}, table => ({
  singletonOnly: check("instance_identity_singleton", sql`${table.singleton}`),
}));

export const customerAccounts = pgTable("customer_accounts", {
  id: serial("id").primaryKey(),
  accountId: varchar("accountId", { length: 100 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  plan: varchar("plan", { length: 20 }).default("free").notNull(),
  maxBusinesses: integer("maxBusinesses").default(1).notNull(),
  maxUsers: integer("maxUsers").default(1).notNull(),
  maxTransactionsPerMonth: integer("maxTransactionsPerMonth").default(100).notNull(),
  features: json("features"),
  subscriptionStatus: varchar("subscriptionStatus", { length: 20 }).default("active").notNull(),
  subscriptionExpiry: date("subscriptionExpiry"),
  isActive: boolean("isActive").default(true).notNull(),
  billingHoldAt: timestamp("billingHoldAt"),
  migratedAt: timestamp("migratedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  accountIdIdx: uniqueIndex("idx_customer_accounts_accountId").on(table.accountId),
}));

export type CustomerAccount = typeof customerAccounts.$inferSelect;
export type InsertCustomerAccount = typeof customerAccounts.$inferInsert;

// Users table (supports both OAuth and local auth)
export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  unionId: varchar("unionId", { length: 255 }).unique(),
  username: varchar("username", { length: 100 }).notNull(),
  passwordHash: varchar("passwordHash", { length: 255 }),
  passwordChangedAt: timestamp("passwordChangedAt"),
  name: varchar("name", { length: 255 }),
  email: varchar("email", { length: 320 }),
  avatar: text("avatar"),
  role: roleEnum("role").default("viewer").notNull(),
  userType: userTypeEnum("userType").default("standard").notNull(),
  phone: varchar("phone", { length: 20 }),
  locationId: bigint("locationId", { mode: "number" }),
  currentBusinessId: bigint("currentBusinessId", { mode: "number" }),
  accountId: varchar("accountId", { length: 100 }),
  accountRefId: bigint("accountRefId", { mode: "number" }).references(() => customerAccounts.id),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  lastSignInAt: timestamp("lastSignInAt").defaultNow().notNull(),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  userIdIdx: index("idx_users_id").on(table.id),
  userDeletedAtIdx: index("idx_users_deletedAt").on(table.deletedAt),
  userIsActiveIdx: index("idx_users_isActive").on(table.isActive),
  userCurrentBusinessIdx: index("idx_users_currentBusinessId").on(table.currentBusinessId),
  userUsernameAccountIdIdx: uniqueIndex("idx_users_username_accountId").on(table.username, table.accountId),
  idx_users_account: index("idx_users_account").on(table.accountId),
}));

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

// Permission matrix - granular permissions per role
export const rolePermissions = pgTable("role_permissions", {
  id: serial("id").primaryKey(),
  roleKey: varchar("roleKey", { length: 50 }).notNull(),
  roleLabel: varchar("roleLabel", { length: 100 }).notNull(),
  permissions: json("permissions").notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
});

export type RolePermission = typeof rolePermissions.$inferSelect;

// Locations table
export const locations = pgTable("locations", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }),
  name: varchar("name", { length: 255 }).notNull(),
  slug: varchar("slug", { length: 100 }).notNull().unique(),
  businessType: varchar("businessType", { length: 50 }),
  country: varchar("country", { length: 100 }),
  county: varchar("county", { length: 100 }),
  subCounty: varchar("subCounty", { length: 100 }),
  address: text("address"),
  businessRegNumber: varchar("businessRegNumber", { length: 100 }),
  phone: varchar("phone", { length: 20 }),
  natureOfBusiness: varchar("natureOfBusiness", { length: 255 }),
  kraPin: varchar("kraPin", { length: 20 }),
  email: varchar("email", { length: 255 }),
  isActive: boolean("isActive").default(true).notNull(),
  defaultMpesaAccountId: bigint("defaultMpesaAccountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  defaultCashAccountId: bigint("defaultCashAccountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  nextBillNumber: bigint("nextBillNumber", { mode: "number" }).default(1).notNull(),
  nextExpenseNumber: bigint("nextExpenseNumber", { mode: "number" }).default(1).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  idx_locations_business_deleted: index("idx_locations_business_deleted").on(table.businessId, table.deletedAt).where(sql`${table.deletedAt} IS NULL`),
}));

export type Location = typeof locations.$inferSelect;

// Accounts table (cash, mpesa, bank accounts per location)
export const accounts = pgTable("accounts", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }),
  businessId: bigint("businessId", { mode: "number" }),
  name: varchar("name", { length: 100 }).notNull(),
  type: typeEnum("type").notNull(),
  accountCode: varchar("accountCode", { length: 20 }),
  accountNumber: varchar("accountNumber", { length: 100 }),
  description: text("description"),
  systemKey: varchar("systemKey", { length: 120 }),
  accountType: accountTypeEnum("accountType"),
  accountSubType: accountSubTypeEnum("accountSubType"),
  coaId: bigint("coaId", { mode: "number" }),
  openingBalance: numeric("openingBalance", { precision: 15, scale: 2 }).default("0.00").notNull(),
  currentBalance: numeric("currentBalance", { precision: 15, scale: 2 }).default("0.00").notNull(),
  currency: varchar("currency", { length: 3 }).default("KES").notNull(),
  isPaymentMethod: boolean("isPaymentMethod").default(false).notNull(),
  isSystemGenerated: boolean("isSystemGenerated").default(false).notNull(),
  isContra: boolean("isContra").default(false),
  parentAccountId: bigint("parentAccountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  externalId: varchar("externalId", { length: 255 }),
  externalSystem: varchar("externalSystem", { length: 50 }),
  lastSyncedAt: timestamp("lastSyncedAt"),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  accountTypeIdx: index("idx_accounts_type").on(table.accountType),
  businessIdx: index("idx_accounts_business").on(table.businessId),
  systemKeyIdx: uniqueIndex("uq_accounts_business_system_key").on(table.businessId, table.systemKey),
  coaIdx: index("idx_accounts_coa").on(table.coaId),
  idx_accounts_location_deleted: index("idx_accounts_location_deleted").on(table.locationId, table.deletedAt).where(sql`${table.deletedAt} IS NULL`),
}));

// ABOUTME: Reference table for Chart of Accounts sub-types with wallet support flag.
export const coaSubtypes = pgTable("coa_subtypes", {
  id: serial("id").primaryKey(),
  subtypeKey: varchar("subtypeKey", { length: 50 }).notNull().unique(),
  displayName: varchar("displayName", { length: 100 }).notNull(),
  accountType: varchar("accountType", { length: 20 }).notNull(),
  walletSupport: boolean("walletSupport").default(false).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
}, (table) => ({
  subtypeKeyIdx: uniqueIndex("idx_coa_subtypes_key").on(table.subtypeKey),
  accountTypeIdx: index("idx_coa_subtypes_account_type").on(table.accountType),
}));

export type CoaSubtype = typeof coaSubtypes.$inferSelect;
export type InsertCoaSubtype = typeof coaSubtypes.$inferInsert;

export type Account = typeof accounts.$inferSelect;

// Ledger entries - now includes drawing and deposit
export const ledgerEntries = pgTable("ledger_entries", {
  id: serial("id").primaryKey(),
  accountId: bigint("accountId", { mode: "number" }).notNull().references(() => accounts.id, { onDelete: "no action" }),
  transactionType: transactionTypeEnum("transactionType").notNull(),
  transactionId: bigint("transactionId", { mode: "number" }).notNull(),
  entryType: entryTypeEnum("entryType").notNull(),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  balanceAfter: numeric("balanceAfter", { precision: 15, scale: 2 }).notNull(),
  description: text("description"),
  refNo: varchar("refNo", { length: 50 }),
  entryDate: date("entryDate").notNull(),
  createdBy: bigint("createdBy", { mode: "number" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  idx_ledger_entries_account_date: index("idx_ledger_entries_account_date").on(table.accountId, table.entryDate, table.deletedAt).where(sql`${table.deletedAt} IS NULL`),
  idx_ledger_entries_transaction: index("idx_ledger_entries_transaction").on(table.transactionType, table.transactionId),
}));

export type LedgerEntry = typeof ledgerEntries.$inferSelect;

// Daily sales
export const dailySales = pgTable("daily_sales", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }).notNull().references(() => locations.id, { onDelete: "no action" }),
  saleDate: date("saleDate").notNull(),
  sourceBatchId: varchar("source_batch_id", { length: 255 }),
  cashTotal: numeric("cashTotal", { precision: 15, scale: 2 }).default("0.00").notNull(),
  cardTotal: numeric("cardTotal", { precision: 15, scale: 2 }).default("0.00").notNull(),
  mpesaTotal: numeric("mpesaTotal", { precision: 15, scale: 2 }).default("0.00").notNull(),
  familyBankTotal: numeric("familyBankTotal", { precision: 15, scale: 2 }).default("0.00").notNull(),
  coopBankTotal: numeric("coopBankTotal", { precision: 15, scale: 2 }).default("0.00").notNull(),
  equityBankTotal: numeric("equityBankTotal", { precision: 15, scale: 2 }).default("0.00").notNull(),
  boltTotal: numeric("boltTotal", { precision: 15, scale: 2 }).default("0.00").notNull(),
  glovoTotal: numeric("glovoTotal", { precision: 15, scale: 2 }).default("0.00").notNull(),
  creditCardTotal: numeric("creditCardTotal", { precision: 15, scale: 2 }).default("0.00").notNull(),
  deliveryPartnerTotal: numeric("deliveryPartnerTotal", { precision: 15, scale: 2 }).default("0.00").notNull(),
  netSales: numeric("netSales", { precision: 15, scale: 2 }).default("0.00").notNull(),
  discountAmount: numeric("discountAmount", { precision: 15, scale: 2 }).default("0.00").notNull(),
  voidAmount: numeric("voidAmount", { precision: 15, scale: 2 }).default("0.00").notNull(),
  unpaidAmount: numeric("unpaidAmount", { precision: 15, scale: 2 }).default("0.00").notNull(),
  ticketCount: integer("ticketCount").default(0),
  orderCount: integer("orderCount").default(0),
  voidCount: integer("voidCount").default(0),
  giftCount: integer("giftCount").default(0),
  notes: text("notes"),
  unpaidNotes: text("unpaidNotes"),
  enteredBy: bigint("enteredBy", { mode: "number" }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  idx_daily_sales_location_date: index("idx_daily_sales_location_date").on(table.locationId, table.saleDate),
  idx_daily_sales_deleted: index("idx_daily_sales_deleted").on(table.deletedAt).where(sql`${table.deletedAt} IS NULL`),
  idx_daily_sales_source_batch: index("idx_daily_sales_source_batch").on(table.sourceBatchId),
}));

export type DailySale = typeof dailySales.$inferSelect;

// External channel mappings for daily sales ingestion from integrated systems
export const externalChannelMappings = pgTable("external_channel_mappings", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }).notNull(),
  sourceSystem: varchar("sourceSystem", { length: 50 }).notNull(),
  channelKey: varchar("channelKey", { length: 100 }).notNull(),
  channelLabel: varchar("channelLabel", { length: 255 }),
  paymentMethodId: bigint("paymentMethodId", { mode: "number" }),
  accountId: bigint("accountId", { mode: "number" }),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
});

export type ExternalChannelMapping = typeof externalChannelMappings.$inferSelect;

// Expense categories
export const expenseCategories = pgTable("expense_categories", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }),
  locationId: bigint("locationId", { mode: "number" }),
  name: varchar("name", { length: 100 }).notNull(),
  description: text("description"),
  color: varchar("color", { length: 20 }).default("#C73E1D"),
  accountingClass: accountingClassEnum("accountingClass").default("operating_expense"),
  defaultAccountId: bigint("defaultAccountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  externalAccountCode: varchar("externalAccountCode", { length: 50 }),
  externalSystem: varchar("externalSystem", { length: 50 }),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  businessIdx: index("idx_expense_category_business").on(table.businessId),
  defaultAccountIdx: index("idx_expense_categories_default_account").on(table.defaultAccountId),
}));

export type ExpenseCategory = typeof expenseCategories.$inferSelect;

// Expenses
export const expenses = pgTable("expenses", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }).notNull(),
  businessId: bigint("businessId", { mode: "number" }),
  categoryId: bigint("categoryId", { mode: "number" }).notNull().references(() => expenseCategories.id, { onDelete: "no action" }),
  supplierId: bigint("supplierId", { mode: "number" }).references(() => suppliers.id, { onDelete: "no action" }),
  expenseNumber: varchar("expenseNumber", { length: 50 }),
  billId: bigint("billId", { mode: "number" }).references(() => bills.id, { onDelete: "no action" }),
  refNo: varchar("refNo", { length: 50 }),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  description: text("description").notNull(),
  expenseDate: date("expenseDate").notNull(),
  paymentMethod: paymentMethod2Enum("paymentMethod").notNull(),
  accountId: bigint("accountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  receiptImageUrl: text("receiptImageUrl"),
  mpesaTxnId: varchar("mpesaTxnId", { length: 20 }),
  expenseRef: varchar("expenseRef", { length: 50 }),
  isReimbursable: boolean("isReimbursable").default(false),
  reimbursedTo: bigint("reimbursedTo", { mode: "number" }),
  isFixedAsset: boolean("isFixedAsset").default(false),
  fixedAssetItemId: bigint("fixedAssetItemId", { mode: "number" }).references(() => items.id, { onDelete: "no action" }),
  usefulLifeMonths: integer("usefulLifeMonths"),
  depreciationMethod: depreciationMethodEnum("depreciationMethod"),
  salvageValue: numeric("salvageValue", { precision: 15, scale: 2 }),
  journalEntryId: bigint("journalEntryId", { mode: "number" }).references(() => journalEntries.id, { onDelete: "no action" }),
  reversedAt: timestamp("reversedAt"),
  reversedBy: bigint("reversedBy", { mode: "number" }),
  enteredBy: bigint("enteredBy", { mode: "number" }).notNull().references(() => users.id, { onDelete: "no action" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  idx_expenses_location_deleted: index("idx_expenses_location_deleted").on(table.locationId, table.deletedAt).where(sql`${table.deletedAt} IS NULL`),
  idx_expenses_business_deleted: index("idx_expenses_business_deleted").on(table.businessId, table.deletedAt).where(sql`${table.deletedAt} IS NULL`),
  idx_expenses_category_date: index("idx_expenses_category_date").on(table.categoryId, table.expenseDate),
  idx_expenses_supplier: index("idx_expenses_supplier").on(table.supplierId),
  idx_expenses_bill: index("idx_expenses_bill").on(table.billId),
  idx_expenses_journal_entry: index("idx_expenses_journal_entry").on(table.journalEntryId),
  idx_expenses_fixed_asset: index("idx_expenses_fixed_asset").on(table.fixedAssetItemId),
  idx_expenses_entered_by: index("idx_expenses_entered_by").on(table.enteredBy),
}));

export type Expense = typeof expenses.$inferSelect;

// Expense line items - for expenses with multiple categories
export const expenseItems = pgTable("expense_items", {
  id: serial("id").primaryKey(),
  expenseId: bigint("expenseId", { mode: "number" }).notNull().references(() => expenses.id, { onDelete: "no action" }),
  itemName: varchar("itemName", { length: 255 }).notNull(),
  quantity: numeric("quantity", { precision: 10, scale: 3 }).default("1.000").notNull(),
  unitPrice: numeric("unitPrice", { precision: 15, scale: 2 }).notNull(),
  totalPrice: numeric("totalPrice", { precision: 15, scale: 2 }).notNull(),
  categoryId: bigint("categoryId", { mode: "number" }).notNull().references(() => expenseCategories.id, { onDelete: "no action" }),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
});

export type ExpenseItem = typeof expenseItems.$inferSelect;

// Suppliers
export const suppliers = pgTable("suppliers", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }).notNull(),
  locationId: bigint("locationId", { mode: "number" }),
  name: varchar("name", { length: 255 }).notNull(),
  phone: varchar("phone", { length: 20 }),
  email: varchar("email", { length: 255 }),
  contactPerson: varchar("contactPerson", { length: 255 }),
  kraPin: varchar("kraPin", { length: 20 }),
  paymentTermsDays: integer("paymentTermsDays").default(30).notNull(),
  creditLimit: numeric("creditLimit", { precision: 15, scale: 2 }),
  currentBalance: numeric("currentBalance", { precision: 15, scale: 2 }).default("0.00").notNull(),
  totalBilled: numeric("totalBilled", { precision: 15, scale: 2 }).default("0.00").notNull(),
  totalPaid: numeric("totalPaid", { precision: 15, scale: 2 }).default("0.00").notNull(),
  notes: text("notes"),
  autoCategoryId: bigint("autoCategoryId", { mode: "number" }),
  externalId: varchar("externalId", { length: 255 }),
  externalSystem: varchar("externalSystem", { length: 50 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  businessIdx: index("business_idx").on(table.businessId),
  locationIdx: index("location_idx").on(table.locationId),
  deletedIdx: index("deleted_idx").on(table.deletedAt),
  externalIdx: uniqueIndex("uq_suppliers_business_external").on(table.businessId, table.externalSystem, table.externalId).where(sql`${table.externalId} IS NOT NULL AND ${table.deletedAt} IS NULL`),
}));

export type Supplier = typeof suppliers.$inferSelect;

// Bills (accounts payable)
export const bills = pgTable("bills", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }).notNull(),
  businessId: bigint("businessId", { mode: "number" }),
  supplierId: bigint("supplierId", { mode: "number" }).references(() => suppliers.id, { onDelete: "no action" }),
  categoryId: bigint("categoryId", { mode: "number" }).references(() => expenseCategories.id, { onDelete: "no action" }),
  billNumber: varchar("billNumber", { length: 100 }),
  description: text("description").notNull(),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  amountPaid: numeric("amountPaid", { precision: 15, scale: 2 }).default("0.00").notNull(),
  balanceDue: numeric("balanceDue", { precision: 15, scale: 2 }).notNull(),
  issueDate: date("issueDate").notNull(),
  dueDate: date("dueDate").notNull(),
  status: billStatusEnum("status").default("pending").notNull(),
  journalEntryId: bigint("journalEntryId", { mode: "number" }).references(() => journalEntries.id, { onDelete: "no action" }),
  debtId: bigint("debtId", { mode: "number" }).references(() => debts.id, { onDelete: "no action" }),
  externalId: varchar("externalId", { length: 255 }),
  externalSystem: varchar("externalSystem", { length: 50 }),
  reversedAt: timestamp("reversedAt"),
  reversedBy: bigint("reversedBy", { mode: "number" }),
  enteredBy: bigint("enteredBy", { mode: "number" }).references(() => users.id, { onDelete: "no action" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  idx_bills_location_deleted: index("idx_bills_location_deleted").on(table.locationId, table.deletedAt).where(sql`${table.deletedAt} IS NULL`),
  idx_bills_business_deleted: index("idx_bills_business_deleted").on(table.businessId, table.deletedAt).where(sql`${table.deletedAt} IS NULL`),
  idx_bills_status_due_date: index("idx_bills_status_due_date").on(table.status, table.dueDate),
  idx_bills_supplier: index("idx_bills_supplier").on(table.supplierId),
  idx_bills_journal_entry: index("idx_bills_journal_entry").on(table.journalEntryId),
  idx_bills_debt: index("idx_bills_debt").on(table.debtId),
  idx_bills_entered_by: index("idx_bills_entered_by").on(table.enteredBy),
  idx_bills_external: uniqueIndex("uq_bills_business_external").on(table.businessId, table.externalSystem, table.externalId).where(sql`${table.externalId} IS NOT NULL AND ${table.deletedAt} IS NULL`),
}));

export type Bill = typeof bills.$inferSelect;

// Bill line items
export const billItems = pgTable("bill_items", {
  id: serial("id").primaryKey(),
  billId: bigint("billId", { mode: "number" }).notNull().references(() => bills.id, { onDelete: "no action" }),
  itemName: varchar("itemName", { length: 255 }).notNull(),
  quantity: numeric("quantity", { precision: 10, scale: 3 }).default("1.000").notNull(),
  unitPrice: numeric("unitPrice", { precision: 15, scale: 2 }).notNull(),
  totalPrice: numeric("totalPrice", { precision: 15, scale: 2 }).notNull(),
  categoryId: bigint("categoryId", { mode: "number" }).references(() => expenseCategories.id, { onDelete: "no action" }),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
});

export type BillItem = typeof billItems.$inferSelect;

// Master items - for autocomplete and price memory
export const masterItems = pgTable("master_items", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 255 }).notNull().unique(),
  lastUnitPrice: numeric("lastUnitPrice", { precision: 15, scale: 2 }),
  lastCategoryId: bigint("lastCategoryId", { mode: "number" }),
  lastSupplierId: bigint("lastSupplierId", { mode: "number" }),
  usageCount: integer("usageCount").default(1).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
});

export type MasterItem = typeof masterItems.$inferSelect;

// Bill payments
export const billPayments = pgTable("bill_payments", {
  id: serial("id").primaryKey(),
  billId: bigint("billId", { mode: "number" }).notNull().references(() => bills.id, { onDelete: "no action" }),
  paymentMethod: paymentMethod2Enum("paymentMethod").notNull(),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  paymentDate: date("paymentDate").notNull(),
  reference: varchar("reference", { length: 100 }),
  notes: text("notes"),
  accountId: bigint("accountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  journalEntryId: bigint("journalEntryId", { mode: "number" }).references(() => journalEntries.id, { onDelete: "no action" }),
  enteredBy: bigint("enteredBy", { mode: "number" }).notNull().references(() => users.id, { onDelete: "no action" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  idx_bill_payments_bill: index("idx_bill_payments_bill").on(table.billId),
  idx_bill_payments_journal_entry: index("idx_bill_payments_journal_entry").on(table.journalEntryId),
}));

export type BillPayment = typeof billPayments.$inferSelect;

// Subscriptions (recurring software/service costs, branch-scoped or business-wide)
export const subscriptions = pgTable("subscriptions", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }).notNull(),
  locationId: bigint("locationId", { mode: "number" }).references(() => locations.id, { onDelete: "set null" }),
  postingLocationId: bigint("postingLocationId", { mode: "number" }).references(() => locations.id, { onDelete: "set null" }),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  vendorId: bigint("vendorId", { mode: "number" }).references(() => suppliers.id, { onDelete: "set null" }),
  categoryId: bigint("categoryId", { mode: "number" }).references(() => expenseCategories.id, { onDelete: "set null" }),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  currency: varchar("currency", { length: 3 }).default("KES").notNull(),
  cycleUnit: subscriptionCycleEnum("cycleUnit").notNull(),
  cycleCount: integer("cycleCount").default(1).notNull(),
  isOneTime: boolean("isOneTime").default(false).notNull(),
  startDate: date("startDate").notNull(),
  nextDueDate: date("nextDueDate").notNull(),
  autoRenew: boolean("autoRenew").default(false).notNull(),
  status: subscriptionStatusEnum("status").default("active").notNull(),
  cancellationDate: date("cancellationDate"),
  cancelledAt: timestamp("cancelledAt"),
  cancelReason: varchar("cancelReason", { length: 255 }),
  replacedBySubscriptionId: bigint("replacedBySubscriptionId", { mode: "number" }),
  trialEndsAt: date("trialEndsAt"),
  defaultAccountId: bigint("defaultAccountId", { mode: "number" }).references(() => accounts.id, { onDelete: "set null" }),
  postingMode: subscriptionPostingEnum("postingMode").default("bill").notNull(),
  externalSystem: varchar("externalSystem", { length: 50 }),
  externalId: varchar("externalId", { length: 100 }),
  url: varchar("url", { length: 255 }),
  logoUrl: text("logoUrl"),
  notifyEnabled: boolean("notifyEnabled").default(true).notNull(),
  notifyDaysBefore: integer("notifyDaysBefore"),
  notes: text("notes"),
  createdBy: bigint("createdBy", { mode: "number" }).references(() => users.id, { onDelete: "no action" }),
  updatedBy: bigint("updatedBy", { mode: "number" }).references(() => users.id, { onDelete: "no action" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  idx_subscriptions_business_deleted: index("idx_subscriptions_business_deleted").on(table.businessId, table.deletedAt).where(sql`${table.deletedAt} IS NULL`),
  idx_subscriptions_location_deleted: index("idx_subscriptions_location_deleted").on(table.locationId, table.deletedAt),
  idx_subscriptions_next_due: index("idx_subscriptions_next_due").on(table.businessId, table.nextDueDate, table.status).where(sql`${table.deletedAt} IS NULL`),
  idx_subscriptions_category: index("idx_subscriptions_category").on(table.categoryId),
  uq_subscriptions_business_external: uniqueIndex("uq_subscriptions_business_external").on(table.businessId, table.externalSystem, table.externalId).where(sql`${table.externalId} IS NOT NULL AND ${table.deletedAt} IS NULL`),
}));

export type Subscription = typeof subscriptions.$inferSelect;
export type InsertSubscription = typeof subscriptions.$inferInsert;

// Subscription payment history (the "did we actually pay?" ledger)
export const subscriptionPayments = pgTable("subscription_payments", {
  id: serial("id").primaryKey(),
  subscriptionId: bigint("subscriptionId", { mode: "number" }).notNull().references(() => subscriptions.id, { onDelete: "no action" }),
  businessId: bigint("businessId", { mode: "number" }).notNull(),
  locationId: bigint("locationId", { mode: "number" }),
  cycleDueDate: date("cycleDueDate").notNull(),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  paidDate: date("paidDate"),
  accountId: bigint("accountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  paymentMethod: paymentMethod2Enum("paymentMethod"),
  reference: varchar("reference", { length: 100 }),
  confirmed: boolean("confirmed").default(true).notNull(),
  expenseId: bigint("expenseId", { mode: "number" }).references(() => expenses.id, { onDelete: "set null" }),
  billId: bigint("billId", { mode: "number" }).references(() => bills.id, { onDelete: "set null" }),
  journalEntryId: bigint("journalEntryId", { mode: "number" }).references(() => journalEntries.id, { onDelete: "set null" }),
  notes: text("notes"),
  recordedBy: bigint("recordedBy", { mode: "number" }).references(() => users.id, { onDelete: "no action" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  idx_sub_payments_subscription: index("idx_sub_payments_subscription").on(table.subscriptionId, table.cycleDueDate),
  uq_sub_payments_cycle: uniqueIndex("uq_sub_payments_cycle").on(table.subscriptionId, table.cycleDueDate).where(sql`${table.deletedAt} IS NULL`),
  idx_sub_payments_business_date: index("idx_sub_payments_business_date").on(table.businessId, table.paidDate),
}));

export type SubscriptionPayment = typeof subscriptionPayments.$inferSelect;
export type InsertSubscriptionPayment = typeof subscriptionPayments.$inferInsert;

// Recurring bill templates
export const recurringBillTemplates = pgTable("recurring_bill_templates", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }).notNull().references(() => locations.id, { onDelete: "cascade" }),
  businessId: bigint("businessId", { mode: "number" }).references(() => businesses.id, { onDelete: "cascade" }),
  supplierId: bigint("supplierId", { mode: "number" }).references(() => suppliers.id, { onDelete: "set null" }),
  categoryId: bigint("categoryId", { mode: "number" }).references(() => expenseCategories.id, { onDelete: "set null" }),
  liabilityAccountId: bigint("liabilityAccountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  description: text("description").notNull(),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  frequency: frequencyEnum("frequency").notNull(),
  dayOfWeek: integer("dayOfWeek"),
  dayOfMonth: integer("dayOfMonth"),
  monthOfYear: integer("monthOfYear"),
  nextDueDate: date("nextDueDate").notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  idx_recurring_bills_location_next: index("idx_recurring_bills_location_next").on(table.locationId, table.nextDueDate, table.isActive, table.deletedAt).where(sql`${table.deletedAt} IS NULL`),
}));

export type RecurringBillTemplate = typeof recurringBillTemplates.$inferSelect;

// Employees
export const employees = pgTable("employees", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }).notNull().references(() => locations.id, { onDelete: "no action" }),
  userId: bigint("userId", { mode: "number" }).references(() => users.id, { onDelete: "no action" }),
  fullName: varchar("fullName", { length: 255 }).notNull(),
  phone: varchar("phone", { length: 20 }).notNull(),
  idNumber: varchar("idNumber", { length: 20 }),
  kraPin: varchar("kraPin", { length: 20 }),
  nssfNumber: varchar("nssfNumber", { length: 20 }),
  nhifNumber: varchar("nhifNumber", { length: 20 }),
  salaryType: salaryTypeEnum("salaryType").notNull(),
  basicSalary: numeric("basicSalary", { precision: 15, scale: 2 }).notNull(),
  bankName: varchar("bankName", { length: 100 }),
  bankAccount: varchar("bankAccount", { length: 50 }),
  bankCode: varchar("bankCode", { length: 10 }),
  employmentDate: date("employmentDate").notNull(),
  terminationDate: date("terminationDate"),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
});

export type Employee = typeof employees.$inferSelect;

// Payroll
export const payrollPeriods = pgTable("payroll_periods", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }).notNull(),
  periodName: varchar("periodName", { length: 50 }).notNull(),
  startDate: date("startDate").notNull(),
  endDate: date("endDate").notNull(),
  paymentDate: date("paymentDate").notNull(),
  status: payrollStatusEnum("status").default("open").notNull(),
  generatedBillId: bigint("generatedBillId", { mode: "number" }),
  totalNetPay: numeric("totalNetPay", { precision: 15, scale: 2 }).default("0.00"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
});

export type PayrollPeriod = typeof payrollPeriods.$inferSelect;

export const payrollEntries = pgTable("payroll_entries", {
  id: serial("id").primaryKey(),
  periodId: bigint("periodId", { mode: "number" }).notNull().references(() => payrollPeriods.id, { onDelete: "no action" }),
  employeeId: bigint("employeeId", { mode: "number" }).notNull().references(() => employees.id, { onDelete: "no action" }),
  basicPay: numeric("basicPay", { precision: 15, scale: 2 }).notNull(),
  // Days (or hours) worked in the period — the basis for casual / daily pay.
  daysWorked: numeric("daysWorked", { precision: 8, scale: 2 }),
  advancesDeducted: numeric("advancesDeducted", { precision: 15, scale: 2 }).default("0.00").notNull(),
  deductions: numeric("deductions", { precision: 15, scale: 2 }).default("0.00").notNull(),
  bonuses: numeric("bonuses", { precision: 15, scale: 2 }).default("0.00").notNull(),
  overtimePay: numeric("overtimePay", { precision: 15, scale: 2 }).default("0.00").notNull(),
  payeDeducted: numeric("payeDeducted", { precision: 15, scale: 2 }).default("0.00").notNull(),
  nhifDeducted: numeric("nhifDeducted", { precision: 15, scale: 2 }).default("0.00").notNull(),
  nssfDeducted: numeric("nssfDeducted", { precision: 15, scale: 2 }).default("0.00").notNull(),
  housingLevyDeducted: numeric("housingLevyDeducted", { precision: 15, scale: 2 }).default("0.00").notNull(),
  netPay: numeric("netPay", { precision: 15, scale: 2 }).notNull(),
  // Settlement tracking: how much of netPay has been paid, and the resulting state.
  paidAmount: numeric("paidAmount", { precision: 15, scale: 2 }).default("0.00").notNull(),
  paymentStatus: payrollPaymentStatusEnum("paymentStatus").default("unpaid").notNull(),
  paymentMethod: paymentMethodEnum("paymentMethod").default("mpesa").notNull(),
  paidAt: timestamp("paidAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
});

export type PayrollEntry = typeof payrollEntries.$inferSelect;

// Individual payroll disbursements. One row per payment so a period can be paid
// in parts, per person, and each payment can be reversed on its own.
export const payrollPayments = pgTable("payroll_payments", {
  id: serial("id").primaryKey(),
  periodId: bigint("periodId", { mode: "number" }).notNull().references(() => payrollPeriods.id, { onDelete: "no action" }),
  entryId: bigint("entryId", { mode: "number" }).notNull().references(() => payrollEntries.id, { onDelete: "no action" }),
  employeeId: bigint("employeeId", { mode: "number" }).notNull().references(() => employees.id, { onDelete: "no action" }),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  accountId: bigint("accountId", { mode: "number" }).notNull(),
  paymentMethod: paymentMethodEnum("paymentMethod").default("mpesa").notNull(),
  reference: varchar("reference", { length: 100 }),
  paidAt: timestamp("paidAt").defaultNow().notNull(),
  reversedAt: timestamp("reversedAt"),
  reversalReason: text("reversalReason"),
  reversedBy: bigint("reversedBy", { mode: "number" }),
  createdBy: bigint("createdBy", { mode: "number" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  idx_payroll_payments_period: index("idx_payroll_payments_period").on(table.periodId),
  idx_payroll_payments_entry: index("idx_payroll_payments_entry").on(table.entryId),
}));

export type PayrollPayment = typeof payrollPayments.$inferSelect;

export const payrollAdvances = pgTable("payroll_advances", {
  id: serial("id").primaryKey(),
  employeeId: bigint("employeeId", { mode: "number" }).notNull().references(() => employees.id, { onDelete: "no action" }),
  payrollPeriodId: bigint("payrollPeriodId", { mode: "number" }).references(() => payrollPeriods.id, { onDelete: "no action" }),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  balanceRemaining: numeric("balanceRemaining", { precision: 15, scale: 2 }).notNull(),
  requestDate: date("requestDate").notNull(),
  repaymentPeriods: integer("repaymentPeriods").default(1),
  status: advanceStatusEnum("status").default("pending").notNull(),
  approvedBy: bigint("approvedBy", { mode: "number" }).references(() => users.id, { onDelete: "no action" }),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
});

export type PayrollAdvance = typeof payrollAdvances.$inferSelect;

// M-PESA transactions
export const mpesaTransactions = pgTable("mpesa_transactions", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }).notNull().references(() => locations.id, { onDelete: "no action" }),
  txnId: varchar("txnId", { length: 20 }).notNull().unique(),
  txnDate: date("txnDate").notNull(),
  txnTime: varchar("txnTime", { length: 10 }),
  txnType: txnTypeEnum("txnType").notNull(),
  partyName: varchar("partyName", { length: 255 }),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  txnFee: numeric("txnFee", { precision: 15, scale: 2 }).default("0.00").notNull(),
  balance: numeric("balance", { precision: 15, scale: 2 }),
  description: text("description"),
  rawText: text("rawText"),
  isLinked: boolean("isLinked").default(false).notNull(),
  linkedExpenseId: bigint("linkedExpenseId", { mode: "number" }),
  linkedBillId: bigint("linkedBillId", { mode: "number" }),
  linkedSupplierId: bigint("linkedSupplierId", { mode: "number" }),
  sourceAccountId: bigint("sourceAccountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }), // bank account that funded this topup
  destinationAccountId: bigint("destinationAccountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }), // M-PESA wallet that received this topup
  importedBy: bigint("importedBy", { mode: "number" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  idx_mpesa_location_date: index("idx_mpesa_location_date").on(table.locationId, table.txnDate),
  idx_mpesa_source_account: index("idx_mpesa_source_account").on(table.sourceAccountId),
  idx_mpesa_destination_account: index("idx_mpesa_destination_account").on(table.destinationAccountId),
  idx_mpesa_linked_expense: index("idx_mpesa_linked_expense").on(table.linkedExpenseId),
  idx_mpesa_linked_bill: index("idx_mpesa_linked_bill").on(table.linkedBillId),
}));

export type MpesaTransaction = typeof mpesaTransactions.$inferSelect;

// Daily M-PESA Ledger
export const dailyMpesaLedger = pgTable("daily_mpesa_ledger", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }).notNull(),
  accountId: bigint("accountId", { mode: "number" }).notNull().references(() => accounts.id, { onDelete: "no action" }), // specific M-PESA wallet
  ledgerDate: date("ledgerDate").notNull(),
  openingBalance: numeric("openingBalance", { precision: 15, scale: 2 }).notNull(),
  totalTopups: numeric("totalTopups", { precision: 15, scale: 2 }).default("0.00").notNull(),
  totalExpenditures: numeric("totalExpenditures", { precision: 15, scale: 2 }).default("0.00").notNull(),
  totalFees: numeric("totalFees", { precision: 15, scale: 2 }).default("0.00").notNull(),
  closingBalance: numeric("closingBalance", { precision: 15, scale: 2 }).notNull(),
  transactionCount: integer("transactionCount").default(0).notNull(),
  notes: text("notes"),
  enteredBy: bigint("enteredBy", { mode: "number" }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
});

export type DailyMpesaLedger = typeof dailyMpesaLedger.$inferSelect;

// Audit log
export const auditLog = pgTable("audit_log", {
  id: serial("id").primaryKey(),
  tableName: varchar("tableName", { length: 100 }).notNull(),
  recordId: bigint("recordId", { mode: "number" }).notNull(),
  action: actionEnum("action").notNull(),
  oldValues: json("oldValues"),
  newValues: json("newValues"),
  changedBy: bigint("changedBy", { mode: "number" }),
  ipAddress: varchar("ipAddress", { length: 45 }),
  userAgent: text("userAgent"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  idx_audit_log_table_record: index("idx_audit_log_table_record").on(table.tableName, table.recordId),
  idx_audit_log_created_at: index("idx_audit_log_created_at").on(table.createdAt),
}));

export type AuditLog = typeof auditLog.$inferSelect;

// User login/logout sessions used for platform analytics
export const userSessions = pgTable("user_sessions", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" }).notNull().references(() => users.id),
  accountId: varchar("accountId", { length: 100 }),
  accountRefId: bigint("accountRefId", { mode: "number" }),
  businessId: bigint("businessId", { mode: "number" }),
  action: varchar("action", { length: 20 }).notNull().default("login"),
  ipAddress: varchar("ipAddress", { length: 45 }),
  userAgent: text("userAgent"),
  location: varchar("location", { length: 255 }),
  sessionDuration: integer("sessionDuration"),
  loginAt: timestamp("loginAt").defaultNow().notNull(),
  logoutAt: timestamp("logoutAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  idxUserId: index("idx_user_sessions_user_id").on(table.userId),
  idxAccountId: index("idx_user_sessions_account_id").on(table.accountId),
  idxAction: index("idx_user_sessions_action").on(table.action),
  idxLoginAt: index("idx_user_sessions_login_at").on(table.loginAt),
}));

export type UserSession = typeof userSessions.$inferSelect;
export type InsertUserSession = typeof userSessions.$inferInsert;

// Password reset tokens
export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" }).notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: varchar("tokenHash", { length: 255 }).notNull().unique(),
  expiresAt: timestamp("expiresAt").notNull(),
  usedAt: timestamp("usedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  idxUserId: index("idx_password_reset_tokens_user_id").on(table.userId),
  idxTokenHash: index("idx_password_reset_tokens_token_hash").on(table.tokenHash),
  idxExpiresAt: index("idx_password_reset_tokens_expires_at").on(table.expiresAt),
}));

export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;
export type InsertPasswordResetToken = typeof passwordResetTokens.$inferInsert;

// A one-time recovery capability for an administrator-initiated password change.
export const passwordChangeEvents = pgTable("password_change_events", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" }).notNull().references(() => users.id, { onDelete: "cascade" }),
  actorId: bigint("actorId", { mode: "number" }).references(() => users.id, { onDelete: "set null" }),
  accountId: varchar("accountId", { length: 100 }),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull().unique(),
  expiresAt: timestamp("expiresAt").notNull(),
  reportedAt: timestamp("reportedAt"),
  resolvedAt: timestamp("resolvedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({
  userIdx: index("idx_password_change_events_user").on(table.userId),
  accountIdx: index("idx_password_change_events_account").on(table.accountId),
  reportedIdx: index("idx_password_change_events_reported").on(table.reportedAt),
}));

// Businesses (multi-tenancy)
export const businesses = pgTable("businesses", {
  id: serial("id").primaryKey(),
  accountId: varchar("accountId", { length: 100 }).notNull(),
  accountRefId: bigint("accountRefId", { mode: "number" }).references(() => customerAccounts.id),
  name: varchar("name", { length: 255 }).notNull(),
  slug: varchar("slug", { length: 100 }).notNull().unique(),
  businessType: varchar("businessType", { length: 50 }),
  country: varchar("country", { length: 100 }),
  county: varchar("county", { length: 100 }),
  subCounty: varchar("subCounty", { length: 100 }),
  address: text("address"),
  businessRegNumber: varchar("businessRegNumber", { length: 100 }),
  phone: varchar("phone", { length: 20 }),
  natureOfBusiness: varchar("natureOfBusiness", { length: 255 }),
  kraPin: varchar("kraPin", { length: 20 }),
  email: varchar("email", { length: 255 }),
  plan: varchar("plan", { length: 20 }).default("free").notNull(),
  maxBranches: integer("maxBranches").default(1),
  maxUsers: integer("maxUsers").default(1),
  maxTransactionsPerMonth: integer("maxTransactionsPerMonth").default(100),
  features: json("features"),
  subscriptionStatus: varchar("subscriptionStatus", { length: 20 }).default("active"),
  subscriptionExpiry: date("subscriptionExpiry"),
  fiscalYearStartMonth: integer("fiscalYearStartMonth").default(4).notNull(),
  isMultiLocation: boolean("isMultiLocation").default(true).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  isDemo: boolean("isDemo").default(false).notNull(),
  isWhiteLabel: boolean("isWhiteLabel").default(false).notNull(),
  whiteLabelDomain: varchar("whiteLabelDomain", { length: 255 }),
  referralCode: varchar("referralCode", { length: 50 }),
  referredByBusinessId: bigint("referredByBusinessId", { mode: "number" }),
  referredByUserId: bigint("referredByUserId", { mode: "number" }),
  firstMonthDiscountApplied: boolean("firstMonthDiscountApplied").default(false).notNull(),
  partnerId: bigint("partnerId", { mode: "number" }),
  revSharePercent: numeric("revSharePercent", { precision: 5, scale: 2 }).default("20.00"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  idx_businesses_account_deleted: index("idx_businesses_account_deleted").on(table.accountId, table.deletedAt).where(sql`${table.deletedAt} IS NULL`),
}));

export type Business = typeof businesses.$inferSelect;

// Business logos (letterheads and brand assets)
export const businessLogos = pgTable("business_logos", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }).notNull(),
  fileName: varchar("fileName", { length: 255 }).notNull(),
  mimeType: varchar("mimeType", { length: 100 }).notNull(),
  fileData: text("fileData").notNull(),
  width: integer("width"),
  height: integer("height"),
  sizeBytes: integer("sizeBytes").notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  uploadedBy: bigint("uploadedBy", { mode: "number" }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  bizLogoBusinessIdx: index("idx_business_logos_businessId").on(table.businessId),
  bizLogoIsActiveIdx: index("idx_business_logos_isActive").on(table.isActive),
  bizLogoUploadedByIdx: index("idx_business_logos_uploadedBy").on(table.uploadedBy),
  bizLogoDeletedAtIdx: index("idx_business_logos_deletedAt").on(table.deletedAt),
}));

export type BusinessLogo = typeof businessLogos.$inferSelect;

// Business documents (registration certs, KRA, licenses, etc.)
export const businessDocuments = pgTable("business_documents", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }).notNull(),
  documentType: varchar("documentType", { length: 50 }).notNull(),
  fileName: varchar("fileName", { length: 255 }).notNull(),
  fileData: text("fileData").notNull(),
  mimeType: varchar("mimeType", { length: 50 }),
  notes: text("notes"),
  uploadedBy: bigint("uploadedBy", { mode: "number" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
});

export type BusinessDocument = typeof businessDocuments.$inferSelect;

// User-Business junction (many-to-many)
export const userBusinesses = pgTable("user_businesses", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" }).notNull(),
  businessId: bigint("businessId", { mode: "number" }).notNull(),
  role: varchar("role", { length: 50 }).default("admin"),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type UserBusiness = typeof userBusinesses.$inferSelect;

// User-Location junction (many-to-many) for multi-location assignment
export const userLocations = pgTable("user_locations", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" }).notNull(),
  locationId: bigint("locationId", { mode: "number" }).notNull(),
  isPrimary: boolean("isPrimary").default(false).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  assignedAt: timestamp("assignedAt").defaultNow().notNull(),
  assignedBy: bigint("assignedBy", { mode: "number" }),
}, (table) => ({
  userIdIdx: index("idx_user_locations_userId").on(table.userId),
  locationIdIdx: index("idx_user_locations_locationId").on(table.locationId),
  uniqueUserLocation: uniqueIndex("idx_user_locations_unique").on(table.userId, table.locationId),
}));

export type UserLocation = typeof userLocations.$inferSelect;

// One-time invite codes from owners that allow partners to claim allocated business access.
export const allocationInvites = pgTable("allocation_invites", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 20 }).notNull(),
  ownerAccountId: bigint("ownerAccountId", { mode: "number" }).notNull(),
  businessId: bigint("businessId", { mode: "number" }).notNull(),
  rightsProfile: allocationRightsEnum("rightsProfile").notNull(),
  status: allocationInviteStatusEnum("status").default("active").notNull(),
  createdBy: bigint("createdBy", { mode: "number" }).notNull(),
  consumedByPartnerAccountId: bigint("consumedByPartnerAccountId", { mode: "number" }),
  consumedByPartnerUserId: bigint("consumedByPartnerUserId", { mode: "number" }),
  consumedAt: timestamp("consumedAt"),
  revokedAt: timestamp("revokedAt"),
  expiresAt: timestamp("expiresAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  codeUnique: uniqueIndex("uq_allocation_invites_code").on(table.code),
  ownerAccountIdx: index("idx_allocation_invites_ownerAccountId").on(table.ownerAccountId),
  businessIdx: index("idx_allocation_invites_businessId").on(table.businessId),
  statusIdx: index("idx_allocation_invites_status").on(table.status),
  deletedAtIdx: index("idx_allocation_invites_deletedAt").on(table.deletedAt),
}));

export type AllocationInvite = typeof allocationInvites.$inferSelect;

// Active/revoked lifecycle records for partner allocations after invite claim.
export const partnerAllocations = pgTable("partner_allocations", {
  id: serial("id").primaryKey(),
  ownerAccountId: bigint("ownerAccountId", { mode: "number" }).notNull(),
  ownerBusinessId: bigint("ownerBusinessId", { mode: "number" }).notNull(),
  partnerAccountId: bigint("partnerAccountId", { mode: "number" }).notNull(),
  partnerUserId: bigint("partnerUserId", { mode: "number" }).notNull(),
  rightsProfile: allocationRightsEnum("rightsProfile").notNull(),
  inviteId: bigint("inviteId", { mode: "number" }).notNull(),
  status: partnerAllocationStatusEnum("status").default("active").notNull(),
  revokedAt: timestamp("revokedAt"),
  createdBy: bigint("createdBy", { mode: "number" }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  ownerAccountIdx: index("idx_partner_allocations_ownerAccountId").on(table.ownerAccountId),
  ownerBusinessIdx: index("idx_partner_allocations_ownerBusinessId").on(table.ownerBusinessId),
  partnerAccountIdx: index("idx_partner_allocations_partnerAccountId").on(table.partnerAccountId),
  partnerUserIdx: index("idx_partner_allocations_partnerUserId").on(table.partnerUserId),
  inviteIdx: uniqueIndex("uq_partner_allocations_inviteId").on(table.inviteId),
  statusIdx: index("idx_partner_allocations_status").on(table.status),
  deletedAtIdx: index("idx_partner_allocations_deletedAt").on(table.deletedAt),
}));

export type PartnerAllocation = typeof partnerAllocations.$inferSelect;

// Generic attachments (photos for daily_sales, expenses, bills)
export const attachments = pgTable("attachments", {
  id: serial("id").primaryKey(),
  recordType: varchar("recordType", { length: 50 }).notNull(),
  recordId: bigint("recordId", { mode: "number" }).notNull(),
  imageData: text("imageData").notNull(),
  mimeType: varchar("mimeType", { length: 50 }).default("image/jpeg"),
  caption: varchar("caption", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  deletedAt: timestamp("deletedAt"),
});

export type Attachment = typeof attachments.$inferSelect;

// App settings (feature toggles)
export const appSettings = pgTable("app_settings", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }),
  key: varchar("key", { length: 100 }).notNull(),
  value: text("value"),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
});

export type AppSetting = typeof appSettings.$inferSelect;

// Feedback questionnaires
export const feedbackQuestionnaires = pgTable("feedback_questionnaires", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description"),
  questions: json("questions").notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type FeedbackQuestionnaire = typeof feedbackQuestionnaires.$inferSelect;

// Feedback responses
export const feedbackResponses = pgTable("feedback_responses", {
  id: serial("id").primaryKey(),
  questionnaireId: bigint("questionnaireId", { mode: "number" }).notNull(),
  respondentName: varchar("respondentName", { length: 255 }),
  respondentEmail: varchar("respondentEmail", { length: 320 }),
  answers: json("answers").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type FeedbackResponse = typeof feedbackResponses.$inferSelect;

// Payment methods - configurable per business (account linking happens at branch level)
export const paymentMethods = pgTable("payment_methods", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }),
  accountRefId: bigint("accountRefId", { mode: "number" }).references(() => customerAccounts.id),
  name: varchar("name", { length: 100 }).notNull(),
  code: varchar("code", { length: 50 }).notNull(),
  color: varchar("color", { length: 20 }).default("#C73E1D"),
  sortOrder: integer("sortOrder").default(0).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
});

export type PaymentMethod = typeof paymentMethods.$inferSelect;

// Location-PaymentMethod junction (which methods a location accepts + which account they link to)
export const locationPaymentMethods = pgTable("location_payment_methods", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }).notNull(),
  paymentMethodId: bigint("paymentMethodId", { mode: "number" }).notNull(),
  linkedAccountId: bigint("linkedAccountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type LocationPaymentMethod = typeof locationPaymentMethods.$inferSelect;

// Daily sale payments (child records linking daily sales to payment methods)
export const dailySalePayments = pgTable("daily_sale_payments", {
  id: serial("id").primaryKey(),
  dailySaleId: bigint("dailySaleId", { mode: "number" }).notNull().references(() => dailySales.id, { onDelete: "no action" }),
  paymentMethodId: bigint("paymentMethodId", { mode: "number" }).notNull(),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type DailySalePayment = typeof dailySalePayments.$inferSelect;

// Business inquiries (landing page registrations)
export const businessInquiries = pgTable("business_inquiries", {
  id: serial("id").primaryKey(),
  businessName: varchar("businessName", { length: 255 }).notNull(),
  contactName: varchar("contactName", { length: 255 }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  phone: varchar("phone", { length: 20 }),
  position: varchar("position", { length: 100 }),
  suggestedPrice: numeric("suggestedPrice", { precision: 10, scale: 2 }),
  notes: text("notes"),
  status: leadStatusEnum("status").default("new").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type BusinessInquiry = typeof businessInquiries.$inferSelect;
export type LeadCommissionStatus = typeof leadCommissionStatusEnum.enumValues[number];

export const leads = pgTable("leads", {
  id: serial("id").primaryKey(),
  creatorUserId: bigint("creatorUserId", { mode: "number" }).notNull().references(() => users.id, { onDelete: "no action" }),
  creatorAccountRefId: bigint("creatorAccountRefId", { mode: "number" }).references(() => customerAccounts.id, { onDelete: "no action" }),
  creatorBusinessId: bigint("creatorBusinessId", { mode: "number" }).references(() => businesses.id, { onDelete: "no action" }),
  businessName: varchar("businessName", { length: 255 }).notNull(),
  contactName: varchar("contactName", { length: 255 }).notNull(),
  email: varchar("email", { length: 320 }),
  normalizedEmail: varchar("normalizedEmail", { length: 320 }),
  phone: varchar("phone", { length: 20 }),
  normalizedPhone: varchar("normalizedPhone", { length: 20 }),
  status: leadStatusEnum("status").default("new").notNull(),
  matchedUserId: bigint("matchedUserId", { mode: "number" }).references(() => users.id, { onDelete: "no action" }),
  matchedAccountRefId: bigint("matchedAccountRefId", { mode: "number" }).references(() => customerAccounts.id, { onDelete: "no action" }),
  matchedBusinessId: bigint("matchedBusinessId", { mode: "number" }).references(() => businesses.id, { onDelete: "no action" }),
  joinedAt: timestamp("joinedAt"),
  joinedViaReferral: boolean("joinedViaReferral").default(false).notNull(),
  referralCodeUsed: varchar("referralCodeUsed", { length: 50 }),
  referredByBusinessId: bigint("referredByBusinessId", { mode: "number" }).references(() => businesses.id, { onDelete: "no action" }),
  referredByUserId: bigint("referredByUserId", { mode: "number" }).references(() => users.id, { onDelete: "no action" }),
  commissionStatus: leadCommissionStatusEnum("commissionStatus").default("pending").notNull(),
  commissionEligible: boolean("commissionEligible").default(false).notNull(),
  emailInvitedAt: timestamp("emailInvitedAt"),
  smsPreparedAt: timestamp("smsPreparedAt"),
  lastInvitationChannel: varchar("lastInvitationChannel", { length: 20 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  creatorUserIdx: index("idx_leads_creator_user").on(table.creatorUserId),
  creatorAccountIdx: index("idx_leads_creator_account").on(table.creatorAccountRefId),
  creatorBusinessIdx: index("idx_leads_creator_business").on(table.creatorBusinessId),
  normalizedEmailIdx: index("idx_leads_normalized_email").on(table.normalizedEmail),
  normalizedPhoneIdx: index("idx_leads_normalized_phone").on(table.normalizedPhone),
  statusIdx: index("idx_leads_status").on(table.status),
  matchedAccountIdx: index("idx_leads_matched_account").on(table.matchedAccountRefId),
  deletedAtIdx: index("idx_leads_deleted_at").on(table.deletedAt),
}));

export type Lead = typeof leads.$inferSelect;
export type InsertLead = typeof leads.$inferInsert;

// Budgets per category per location per month
export const budgets = pgTable("budgets", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }),
  categoryId: bigint("categoryId", { mode: "number" }),
  month: integer("month").notNull(),
  year: integer("year").notNull(),
  amount: numeric("amount", { precision: 15, scale: 2 }).default("0.00").notNull(),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
});

export type Budget = typeof budgets.$inferSelect;

// ── Budget Plan Model (period-aware, replaces legacy budgets table) ─────
export const budgetPlans = pgTable("budget_plans", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }),
  fiscalYearStart: integer("fiscalYearStart").notNull(),
  period: budgetPeriodEnum("period").default("monthly").notNull(),
  name: varchar("name", { length: 255 }),
  notes: text("notes"),
  status: budgetPlanStatusEnum("status").default("draft").notNull(),
  createdById: bigint("createdById", { mode: "number" }),
  legacyGroupKey: varchar("legacyGroupKey", { length: 64 }),
  lockedAt: timestamp("lockedAt"),
  lockedById: bigint("lockedById", { mode: "number" }),
  archivedAt: timestamp("archivedAt"),
  archivedById: bigint("archivedById", { mode: "number" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  planLocationIdx: index("idx_budget_plans_locationId").on(table.locationId),
  planFiscalYearIdx: index("idx_budget_plans_fiscalYearStart").on(table.fiscalYearStart),
  planPeriodIdx: index("idx_budget_plans_period").on(table.period),
  planStatusIdx: index("idx_budget_plans_status").on(table.status),
  planLegacyKeyIdx: index("idx_budget_plans_legacyGroupKey").on(table.legacyGroupKey),
  planDeletedAtIdx: index("idx_budget_plans_deletedAt").on(table.deletedAt),
}));

export type BudgetPlan = typeof budgetPlans.$inferSelect;
export type InsertBudgetPlan = typeof budgetPlans.$inferInsert;

export const budgetPlanBuckets = pgTable("budget_plan_buckets", {
  id: serial("id").primaryKey(),
  planId: bigint("planId", { mode: "number" }).notNull().references(() => budgetPlans.id, { onDelete: "cascade" }),
  bucketType: varchar("bucketType", { length: 16 }).notNull(),
  bucketIndex: integer("bucketIndex").notNull(),
  startMonth: integer("startMonth").notNull(),
  endMonth: integer("endMonth").notNull(),
  label: varchar("label", { length: 64 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
}, (table) => ({
  bucketPlanIdx: index("idx_budget_plan_buckets_planId").on(table.planId),
  bucketTypeIdx: index("idx_budget_plan_buckets_bucketType").on(table.bucketType),
  bucketPlanIndexIdx: uniqueIndex("idx_budget_plan_buckets_plan_index").on(table.planId, table.bucketType, table.bucketIndex),
}));

export type BudgetPlanBucket = typeof budgetPlanBuckets.$inferSelect;
export type InsertBudgetPlanBucket = typeof budgetPlanBuckets.$inferInsert;

export const budgetBucketLines = pgTable("budget_bucket_lines", {
  id: serial("id").primaryKey(),
  bucketId: bigint("bucketId", { mode: "number" }).notNull().references(() => budgetPlanBuckets.id, { onDelete: "cascade" }),
  categoryId: bigint("categoryId", { mode: "number" }).notNull().references(() => expenseCategories.id, { onDelete: "no action" }),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull().default("0.00"),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
}, (table) => ({
  lineBucketIdx: index("idx_budget_bucket_lines_bucketId").on(table.bucketId),
  lineCategoryIdx: index("idx_budget_bucket_lines_categoryId").on(table.categoryId),
}));

export type BudgetBucketLine = typeof budgetBucketLines.$inferSelect;
export type InsertBudgetBucketLine = typeof budgetBucketLines.$inferInsert;

// Debts tracking per location
export const debts = pgTable("debts", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }),
  businessId: bigint("businessId", { mode: "number" }),
  creditorName: varchar("creditorName", { length: 255 }).notNull(),
  description: text("description"),
  totalAmount: numeric("totalAmount", { precision: 15, scale: 2 }).notNull().default("0.00"),
  paidAmount: numeric("paidAmount", { precision: 15, scale: 2 }).notNull().default("0.00"),
  interestRate: numeric("interestRate", { precision: 5, scale: 2 }).default("0.00"),
  dueDate: timestamp("dueDate"),
  loanDate: timestamp("loanDate").defaultNow().notNull(),
  installmentAmount: numeric("installmentAmount", { precision: 15, scale: 2 }),
  destinationAccountId: bigint("destinationAccountId", { mode: "number" }),
  loanAccountId: bigint("loanAccountId", { mode: "number" }),
  isDisbursed: boolean("isDisbursed").default(false).notNull(),
  disbursementDate: timestamp("disbursementDate"),
  disbursementFee: numeric("disbursementFee", { precision: 15, scale: 2 }),
  recurringBillTemplateId: bigint("recurringBillTemplateId", { mode: "number" }),
  status: varchar("status", { length: 50 }).notNull().default("active"),
  paymentSchedule: varchar("paymentSchedule", { length: 50 }).default("monthly"),
  notes: text("notes"),
  createdBy: bigint("createdBy", { mode: "number" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  idx_debts_business_deleted: index("idx_debts_business_deleted").on(table.businessId, table.deletedAt).where(sql`${table.deletedAt} IS NULL`),
  idx_debts_location_deleted: index("idx_debts_location_deleted").on(table.locationId, table.deletedAt).where(sql`${table.deletedAt} IS NULL`),
  idx_debts_status: index("idx_debts_status").on(table.status),
}));

export type Debt = typeof debts.$inferSelect;

// Payroll settings (statutory deduction rates per location)
export const payrollSettings = pgTable("payroll_settings", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }),
  nhifRate: numeric("nhifRate", { precision: 5, scale: 2 }).default("2.75"),
  nssfTier1Limit: numeric("nssfTier1Limit", { precision: 15, scale: 2 }).default("7000.00"),
  nssfTier1Employee: numeric("nssfTier1Employee", { precision: 15, scale: 2 }).default("420.00"),
  nssfTier1Employer: numeric("nssfTier1Employer", { precision: 15, scale: 2 }).default("420.00"),
  nssfTier2Limit: numeric("nssfTier2Limit", { precision: 15, scale: 2 }).default("36000.00"),
  nssfTier2Employee: numeric("nssfTier2Employee", { precision: 15, scale: 2 }).default("1740.00"),
  nssfTier2Employer: numeric("nssfTier2Employer", { precision: 15, scale: 2 }).default("1740.00"),
  personalRelief: numeric("personalRelief", { precision: 15, scale: 2 }).default("2400.00"),
  insuranceRelief: numeric("insuranceRelief", { precision: 15, scale: 2 }).default("0.00"),
  payeBands: json("payeBands"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
});

export type PayrollSetting = typeof payrollSettings.$inferSelect;

// COGS (food cost) targets per location
export const cogsTargets = pgTable("cogs_targets", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }),
  targetFoodCostPercent: numeric("targetFoodCostPercent", { precision: 5, scale: 2 }).default("35.00"),
  alertThresholdPercent: numeric("alertThresholdPercent", { precision: 5, scale: 2 }).default("38.00"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
});

export type CogsTarget = typeof cogsTargets.$inferSelect;

// Account balance alert configuration
export const alertsConfig = pgTable("alerts_config", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }),
  accountId: bigint("accountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  minBalance: numeric("minBalance", { precision: 15, scale: 2 }).default("10000.00"),
  notifyEmail: varchar("notifyEmail", { length: 320 }),
  notifyPhone: varchar("notifyPhone", { length: 20 }),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
});

export type AlertConfig = typeof alertsConfig.$inferSelect;

// Alerts log
export const alertsLog = pgTable("alerts_log", {
  id: serial("id").primaryKey(),
  type: varchar("type", { length: 50 }).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  message: text("message"),
  severity: severityEnum("severity").default("info").notNull(),
  locationId: bigint("locationId", { mode: "number" }),
  accountId: bigint("accountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  isRead: boolean("isRead").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type AlertLog = typeof alertsLog.$inferSelect;

// Purchase Orders
export const purchaseOrders = pgTable("purchase_orders", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }).notNull(),
  supplierId: bigint("supplierId", { mode: "number" }),
  billId: bigint("billId", { mode: "number" }),
  poNumber: varchar("poNumber", { length: 50 }),
  description: text("description"),
  status: orderStatusEnum("status").default("draft").notNull(),
  subtotal: numeric("subtotal", { precision: 15, scale: 2 }).default("0.00"),
  taxAmount: numeric("taxAmount", { precision: 15, scale: 2 }).default("0.00"),
  total: numeric("total", { precision: 15, scale: 2 }).default("0.00"),
  deliveryDate: date("deliveryDate"),
  deliveryNotes: text("deliveryNotes"),
  terms: text("terms"),
  createdBy: bigint("createdBy", { mode: "number" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
});

export type PurchaseOrder = typeof purchaseOrders.$inferSelect;

export const purchaseOrderItems = pgTable("purchase_order_items", {
  id: serial("id").primaryKey(),
  poId: bigint("poId", { mode: "number" }).notNull(),
  itemName: varchar("itemName", { length: 255 }).notNull(),
  quantity: numeric("quantity", { precision: 10, scale: 3 }).default("1.000").notNull(),
  unitPrice: numeric("unitPrice", { precision: 15, scale: 2 }).notNull(),
  totalPrice: numeric("totalPrice", { precision: 15, scale: 2 }).notNull(),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  deletedAt: timestamp("deletedAt"),
});

export type PurchaseOrderItem = typeof purchaseOrderItems.$inferSelect;

// M-PESA reconciliation
export const mpesaReconciliation = pgTable("mpesa_reconciliation", {
  id: serial("id").primaryKey(),
  txnDate: date("txnDate").notNull(),
  orphanCount: integer("orphanCount").default(0),
  orphanTotal: numeric("orphanTotal", { precision: 15, scale: 2 }).default("0.00"),
  matchedCount: integer("matchedCount").default(0),
  matchedTotal: numeric("matchedTotal", { precision: 15, scale: 2 }).default("0.00"),
  status: statusEnum("status").default("open").notNull(),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  resolvedAt: timestamp("resolvedAt"),
});

export type MpesaReconciliation = typeof mpesaReconciliation.$inferSelect;

// Notifications (push + in-app)
export const notificationHighlightEnum = pgEnum("notification_highlight", ["highlighted", "faded", "archived"]);
export const notificationClearedReasonEnum = pgEnum("notification_cleared_reason", [
  "user_dismissed",
  "bill_paid",
  "action_completed",
  "manual_clear_all",
  "system_resolved",
  "subscription_paid",
]);

export const notifications = pgTable(
  "notifications",
  {
    id: serial("id").primaryKey(),
    userId: bigint("userId", { mode: "number" }),
    type: varchar("type", { length: 50 }).notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    message: text("message"),
    severity: severityEnum("severity").default("info").notNull(),
    locationId: bigint("locationId", { mode: "number" }),
    entityType: varchar("entityType", { length: 50 }),
    entityId: bigint("entityId", { mode: "number" }),
    isRead: boolean("isRead").default(false).notNull(),
    isPushed: boolean("isPushed").default(false).notNull(),
    // Priority: higher values are shown first (owner broadcasts default to 100, bill notifications to 0)
    priority: integer("priority").default(0).notNull(),
    // Optional banner/link fields
    linkUrl: text("linkUrl"),
    linkLabel: varchar("linkLabel", { length: 255 }),
    linkClicks: integer("linkClicks").default(0).notNull(),
    // Engagement tracking
    readAt: timestamp("readAt"),
    dismissedAt: timestamp("dismissedAt"),
    // Lifecycle state for highlighting
    highlightState: notificationHighlightEnum("highlightState").default("highlighted").notNull(),
    fadedAt: timestamp("fadedAt"),
    lastHighlightedAt: timestamp("lastHighlightedAt").defaultNow().notNull(),
    highlightCount: integer("highlightCount").default(1).notNull(),
    // Archive + clearance tracking
    archivedAt: timestamp("archivedAt"),
    clearedAt: timestamp("clearedAt"),
    clearedReason: notificationClearedReasonEnum("clearedReason"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => ({
    entityIdx: index("idx_notifications_entity").on(table.entityType, table.entityId),
    userHighlightIdx: index("idx_notifications_user_highlight").on(table.userId, table.highlightState),
    archivedIdx: index("idx_notifications_archived").on(table.userId, table.archivedAt),
    priorityIdx: index("idx_notifications_priority").on(table.priority),
    bannerIdx: index("idx_notifications_banner").on(table.userId, table.entityType),
  }),
);

export type Notification = typeof notifications.$inferSelect;
export type NotificationInsert = typeof notifications.$inferInsert;

// Email activity logs (privacy-safe: no recipient PII stored)
export const emailLogs = pgTable("email_logs", {
  id: serial("id").primaryKey(),
  type: emailLogTypeEnum("type").notNull(),
  status: emailStatusEnum("status").notNull().default("pending"),
  errorMessage: text("errorMessage"),
  sentAt: timestamp("sentAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  idxType: index("idx_email_logs_type").on(table.type),
  idxStatus: index("idx_email_logs_status").on(table.status),
  idxCreatedAt: index("idx_email_logs_created_at").on(table.createdAt),
}));

export type EmailLog = typeof emailLogs.$inferSelect;
export type InsertEmailLog = typeof emailLogs.$inferInsert;

// Owner broadcasts sent by super admins
export const ownerBroadcasts = pgTable("owner_broadcasts", {
  id: serial("id").primaryKey(),
  title: varchar("title", { length: 255 }).notNull(),
  message: text("message").notNull(),
  channels: broadcastChannelEnum("channels").array().notNull().default(["email"]),
  sentBy: bigint("sentBy", { mode: "number" }).notNull(),
  recipientCount: integer("recipientCount").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  idxSentBy: index("idx_owner_broadcasts_sent_by").on(table.sentBy),
  idxCreatedAt: index("idx_owner_broadcasts_created_at").on(table.createdAt),
}));

export type OwnerBroadcast = typeof ownerBroadcasts.$inferSelect;
export type InsertOwnerBroadcast = typeof ownerBroadcasts.$inferInsert;

// Supplier price history
export const supplierPriceHistory = pgTable("supplier_price_history", {
  id: serial("id").primaryKey(),
  supplierId: bigint("supplierId", { mode: "number" }),
  itemName: varchar("itemName", { length: 255 }).notNull(),
  billId: bigint("billId", { mode: "number" }),
  unitPrice: numeric("unitPrice", { precision: 15, scale: 2 }).notNull(),
  quantity: numeric("quantity", { precision: 10, scale: 3 }).default("1.000").notNull(),
  priceDate: date("priceDate").notNull(),
  locationId: bigint("locationId", { mode: "number" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type SupplierPriceHistory = typeof supplierPriceHistory.$inferSelect;

// Price alert rules
export const priceAlertRules = pgTable("price_alert_rules", {
  id: serial("id").primaryKey(),
  supplierId: bigint("supplierId", { mode: "number" }),
  itemName: varchar("itemName", { length: 255 }).notNull(),
  expectedPrice: numeric("expectedPrice", { precision: 15, scale: 2 }),
  variancePercent: numeric("variancePercent", { precision: 5, scale: 2 }).default("10.00"),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
});

export type PriceAlertRule = typeof priceAlertRules.$inferSelect;

// Quick actions log
export const quickActionsLog = pgTable("quick_actions_log", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" }),
  action: varchar("action", { length: 50 }).notNull(),
  entityType: varchar("entityType", { length: 50 }),
  entityId: bigint("entityId", { mode: "number" }),
  details: text("details"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type QuickActionLog = typeof quickActionsLog.$inferSelect;

// Web push subscriptions
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" }),
  subscription: json("subscription").notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
});

export type PushSubscription = typeof pushSubscriptions.$inferSelect;

// API Keys for external integrations
export const apiKeys = pgTable("api_keys", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }).notNull(),
  name: varchar("name", { length: 100 }).notNull(),
  keyHash: varchar("keyHash", { length: 255 }).notNull(),
  keyPrefix: varchar("keyPrefix", { length: 20 }).notNull(),
  scopes: json("scopes"),
  lastUsedAt: timestamp("lastUsedAt"),
  expiresAt: timestamp("expiresAt"),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  idx_api_keys_business: index("idx_api_keys_business").on(table.businessId),
  idx_api_keys_key_hash: index("idx_api_keys_key_hash").on(table.keyHash),
}));

export type ApiKey = typeof apiKeys.$inferSelect;

// Machine-to-machine controllers: sibling FinaBill instances allowed to manage this instance.
export const instanceControllers = pgTable("instance_controllers", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  controllerId: varchar("controllerId", { length: 100 }).notNull(),
  keyHash: varchar("keyHash", { length: 64 }).notNull(),
  keyPrefix: varchar("keyPrefix", { length: 20 }).notNull(),
  scopes: json("scopes")
    .$type<string[]>()
    .default(sql`'["instance:read","instance:manage"]'::json`)
    .notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  lastUsedAt: timestamp("lastUsedAt"),
  createdByUserId: bigint("createdByUserId", { mode: "number" }).references(
    () => users.id
  ),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  uqKeyHash: uniqueIndex("uq_instance_controllers_key_hash").on(table.keyHash),
  uqController: uniqueIndex("uq_instance_controllers_controller")
    .on(table.controllerId)
    .where(sql`${table.deletedAt} IS NULL`),
  idxActive: index("idx_instance_controllers_active").on(
    table.isActive,
    table.deletedAt
  ),
}));

export type InstanceController = typeof instanceControllers.$inferSelect;
export type InsertInstanceController = typeof instanceControllers.$inferInsert;

// Integration connections (incoming webhook secrets, OAuth tokens for external systems)
export const integrationConnections = pgTable(
  "integration_connections",
  {
    id: serial("id").primaryKey(),
    businessId: bigint("businessId", { mode: "number" })
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    targetSystem: varchar("targetSystem", { length: 50 }).notNull(),
    authMode: varchar("authMode", { length: 20 }).default("api_key"),
    authData: json("authData"),
    webhookSecret: text("webhookSecret"),
    isActive: boolean("isActive").default(true).notNull(),
    targetBusinessId: bigint("targetBusinessId", { mode: "number" }),
    targetBusinessName: varchar("targetBusinessName", { length: 255 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
    deletedAt: timestamp("deletedAt"),
  },
  (table) => ({
    businessTargetIdx: uniqueIndex("idx_integration_connections_business_target").on(
      table.businessId,
      table.targetSystem
    ),
  })
);

export type IntegrationConnection = typeof integrationConnections.$inferSelect;
export type InsertIntegrationConnection = typeof integrationConnections.$inferInsert;

// ABOUTME: Short-lived first-party pairing sessions between Fina apps (FinaFlow <-> FinaBill).
// ABOUTME: Stores hashed pairing/authorization codes and mutual-connect payload state.
export const integrationConnectSessions = pgTable(
  "integration_connect_sessions",
  {
    id: serial("id").primaryKey(),
    sessionPublicId: varchar("sessionPublicId", { length: 64 }).notNull(),
    initiatorSystem: varchar("initiatorSystem", { length: 50 }).notNull(),
    partnerSystem: varchar("partnerSystem", { length: 50 }).notNull(),
    initiatorBusinessId: bigint("initiatorBusinessId", { mode: "number" }),
    partnerBusinessId: bigint("partnerBusinessId", { mode: "number" }),
    codeHash: varchar("codeHash", { length: 255 }).notNull(),
    codePrefix: varchar("codePrefix", { length: 20 }).notNull(),
    state: varchar("state", { length: 128 }).notNull(),
    codeChallenge: varchar("codeChallenge", { length: 128 }),
    redirectUri: varchar("redirectUri", { length: 500 }),
    scopes: json("scopes"),
    status: varchar("status", { length: 20 }).default("pending").notNull(),
    initiatorApiUrl: varchar("initiatorApiUrl", { length: 500 }),
    initiatorAppUrl: varchar("initiatorAppUrl", { length: 500 }),
    partnerApiUrl: varchar("partnerApiUrl", { length: 500 }),
    partnerAppUrl: varchar("partnerAppUrl", { length: 500 }),
    exchangePayload: json("exchangePayload"),
    createdByUserId: bigint("createdByUserId", { mode: "number" }),
    approvedByUserId: bigint("approvedByUserId", { mode: "number" }),
    expiresAt: timestamp("expiresAt").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  },
  (table) => ({
    publicIdIdx: uniqueIndex("idx_connect_sessions_public_id").on(table.sessionPublicId),
    codePrefixIdx: index("idx_connect_sessions_code_prefix").on(table.codePrefix),
    stateIdx: index("idx_connect_sessions_state").on(table.state),
    statusIdx: index("idx_connect_sessions_status").on(table.status, table.expiresAt),
  })
);

export type IntegrationConnectSession = typeof integrationConnectSessions.$inferSelect;
export type InsertIntegrationConnectSession = typeof integrationConnectSessions.$inferInsert;

// Webhooks
export const webhooks = pgTable("webhooks", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }).notNull(),
  name: varchar("name", { length: 100 }).notNull(),
  url: varchar("url", { length: 500 }).notNull(),
  events: json("events").notNull(),
  secret: varchar("secret", { length: 255 }),
  isActive: boolean("isActive").default(true).notNull(),
  lastTriggeredAt: timestamp("lastTriggeredAt"),
  lastStatus: varchar("lastStatus", { length: 50 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
});

export type Webhook = typeof webhooks.$inferSelect;

// Webhook delivery log
export const webhookDeliveries = pgTable("webhook_deliveries", {
  id: serial("id").primaryKey(),
  webhookId: bigint("webhookId", { mode: "number" }).notNull(),
  event: varchar("event", { length: 50 }).notNull(),
  payload: json("payload"),
  status: varchar("status", { length: 50 }).notNull(),
  statusCode: integer("statusCode"),
  response: text("response"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;

// ── Multi-Currency Support ──────────────────────────────────────────────

export const supportedCurrencies = pgTable("supported_currencies", {
  code: varchar("code", { length: 3 }).primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  symbol: varchar("symbol", { length: 10 }).notNull(),
  decimalPlaces: integer("decimal_places").notNull().default(2),
  isActive: boolean("is_active").default(true).notNull(),
  isDefault: boolean("is_default").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
});

export type SupportedCurrency = typeof supportedCurrencies.$inferSelect;
export type InsertSupportedCurrency = typeof supportedCurrencies.$inferInsert;

export const exchangeRates = pgTable("exchange_rates", {
  id: serial("id").primaryKey(),
  fromCurrency: varchar("from_currency", { length: 3 }).notNull().references(() => supportedCurrencies.code, { onDelete: "no action" }),
  toCurrency: varchar("to_currency", { length: 3 }).notNull().references(() => supportedCurrencies.code, { onDelete: "no action" }),
  rate: numeric("rate", { precision: 18, scale: 8 }).notNull(),
  source: varchar("source", { length: 50 }).default("manual"),
  validFrom: timestamp("valid_from").notNull().defaultNow(),
  validUntil: timestamp("valid_until"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  idx_exchange_rates_pair_valid: index("idx_exchange_rates_pair_valid").on(table.fromCurrency, table.toCurrency, table.validFrom),
}));

export type ExchangeRate = typeof exchangeRates.$inferSelect;
export type InsertExchangeRate = typeof exchangeRates.$inferInsert;

export const businessCurrencies = pgTable("business_currencies", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }).notNull().references(() => businesses.id, { onDelete: "cascade" }),
  currency: varchar("currency", { length: 3 }).notNull().references(() => supportedCurrencies.code, { onDelete: "no action" }),
  isBaseCurrency: boolean("is_base_currency").default(false).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
});

export type BusinessCurrency = typeof businessCurrencies.$inferSelect;
export type InsertBusinessCurrency = typeof businessCurrencies.$inferInsert;

// ── Mobile Wallet Aggregation Framework ────────────────────────────────

// Statement import history. The PDF/CSV and its password are never stored.
export const statementImports = pgTable("statement_imports", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }).notNull(),
  locationId: bigint("locationId", { mode: "number" }).notNull(),
  provider: varchar("provider", { length: 20 }).notNull(),
  sourceType: varchar("sourceType", { length: 20 }).notNull(),
  kind: varchar("kind", { length: 40 }).notNull(),
  fileName: text("fileName"),
  fileSize: integer("fileSize"),
  fileHash: varchar("fileHash", { length: 64 }),
  batchRef: varchar("batchRef", { length: 36 }),
  parserId: varchar("parserId", { length: 50 }),
  parserVersion: varchar("parserVersion", { length: 20 }),
  currency: varchar("currency", { length: 3 }).default("KES").notNull(),
  periodStart: date("periodStart"),
  periodEnd: date("periodEnd"),
  openingBalance: numeric("openingBalance", { precision: 15, scale: 2 }),
  closingBalance: numeric("closingBalance", { precision: 15, scale: 2 }),
  rowCount: integer("rowCount").default(0).notNull(),
  importedCount: integer("importedCount").default(0).notNull(),
  skippedCount: integer("skippedCount").default(0).notNull(),
  duplicateCount: integer("duplicateCount").default(0).notNull(),
  status: varchar("status", { length: 20 }).default("parsed").notNull(),
  errorMessage: text("errorMessage"),
  warnings: jsonb("warnings"),
  analysis: jsonb("analysis"),
  passwordProtected: boolean("passwordProtected").default(false).notNull(),
  importedBy: bigint("importedBy", { mode: "number" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  businessCreatedIdx: index("idx_statement_imports_business_created").on(table.businessId, table.createdAt),
  locationProviderIdx: index("idx_statement_imports_location_provider").on(table.locationId, table.provider),
  fileHashIdx: index("idx_statement_imports_file_hash").on(table.fileHash),
  batchIdx: index("idx_statement_imports_batch").on(table.batchRef),
}));

export type StatementImport = typeof statementImports.$inferSelect;
export type InsertStatementImport = typeof statementImports.$inferInsert;

// Learned merchant-to-category rules. System rules live in shared/statements code.
export const walletCategoryRules = pgTable("wallet_category_rules", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }).notNull(),
  provider: varchar("provider", { length: 20 }),
  matchType: varchar("matchType", { length: 10 }).default("contains").notNull(),
  pattern: varchar("pattern", { length: 255 }).notNull(),
  categoryId: bigint("categoryId", { mode: "number" }).notNull().references(() => expenseCategories.id, { onDelete: "cascade" }),
  priority: integer("priority").default(1000).notNull(),
  source: varchar("source", { length: 10 }).default("user").notNull(),
  hitCount: integer("hitCount").default(0).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdBy: bigint("createdBy", { mode: "number" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  businessActiveIdx: index("idx_wallet_category_rules_business").on(table.businessId, table.isActive),
  uniqueCategoryRule: uniqueIndex("idx_wallet_category_rules_unique")
    .on(table.businessId, table.provider, table.matchType, table.pattern)
    .where(sql`"deletedAt" IS NULL`),
}));

export type WalletCategoryRule = typeof walletCategoryRules.$inferSelect;
export type InsertWalletCategoryRule = typeof walletCategoryRules.$inferInsert;

export const mobileWalletProviders = pgTable("mobile_wallet_providers", {
  code: varchar("code", { length: 20 }).primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  displayName: varchar("display_name", { length: 100 }),
  brandColor: varchar("brand_color", { length: 7 }),
  logoUrl: varchar("logo_url", { length: 255 }),
  supportedCurrencies: varchar("supported_currencies", { length: 100 }),
  isActive: boolean("is_active").default(true).notNull(),
  requiresProvisioning: boolean("requires_provisioning").default(false),
  configSchema: jsonb("config_schema"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
});

export type MobileWalletProvider = typeof mobileWalletProviders.$inferSelect;
export type InsertMobileWalletProvider = typeof mobileWalletProviders.$inferInsert;

export const mobileWalletTransactions = pgTable("mobile_wallet_transactions", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }).notNull(),
  provider: varchar("provider", { length: 20 }).notNull().references(() => mobileWalletProviders.code, { onDelete: "no action" }),
  providerTxnId: varchar("provider_txn_id", { length: 100 }).notNull(),
  providerRef: varchar("provider_ref", { length: 100 }),
  txnDate: date("txnDate").notNull(),
  txnTime: varchar("txnTime", { length: 10 }),
  txnType: varchar("txn_type", { length: 30 }).notNull(),
  direction: varchar("direction", { length: 5 }).notNull(),
  partyName: varchar("partyName", { length: 255 }),
  partyIdentifier: varchar("party_identifier", { length: 100 }),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  currency: varchar("currency", { length: 3 }).default("KES").notNull(),
  txnFee: numeric("txnFee", { precision: 15, scale: 2 }).default("0.00").notNull(),
  balance: numeric("balance", { precision: 15, scale: 2 }),
  description: text("description"),
  rawText: text("rawText"),
  rawPayload: jsonb("raw_payload"),
  categoryId: bigint("categoryId", { mode: "number" }).references(() => expenseCategories.id, { onDelete: "set null" }),
  classificationSource: varchar("classificationSource", { length: 20 }).default("none").notNull(),
  classificationConfidence: numeric("classificationConfidence", { precision: 4, scale: 3 }),
  statementImportId: bigint("statementImportId", { mode: "number" }).references(() => statementImports.id, { onDelete: "set null" }),
  status: varchar("status", { length: 20 }).default("completed").notNull(),
  isReconciled: boolean("is_reconciled").default(false).notNull(),
  isLinked: boolean("is_linked").default(false).notNull(),
  linkedExpenseId: bigint("linkedExpenseId", { mode: "number" }),
  linkedBillId: bigint("linkedBillId", { mode: "number" }),
  linkedSupplierId: bigint("linkedSupplierId", { mode: "number" }),
  sourceAccountId: bigint("sourceAccountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  destinationAccountId: bigint("destinationAccountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  importedBy: bigint("importedBy", { mode: "number" }),
  baseCurrency: varchar("base_currency", { length: 3 }),
  baseAmount: numeric("base_amount", { precision: 15, scale: 2 }),
  conversionRate: numeric("conversion_rate", { precision: 18, scale: 8 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  uniqueProviderTxn: uniqueIndex("idx_wallet_txn_provider_txn").on(table.provider, table.providerTxnId),
  walletTxnLocationIdx: index("idx_wallet_txn_location").on(table.locationId),
  walletTxnStatusIdx: index("idx_wallet_txn_status").on(table.status),
  walletTxnStatementImportIdx: index("idx_wallet_txn_statement_import").on(table.statementImportId),
  walletTxnCategoryIdx: index("idx_wallet_txn_category").on(table.categoryId),
}));

export type MobileWalletTransaction = typeof mobileWalletTransactions.$inferSelect;
export type InsertMobileWalletTransaction = typeof mobileWalletTransactions.$inferInsert;

export const mobileWalletDailyLedger = pgTable("mobile_wallet_daily_ledger", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }).notNull(),
  provider: varchar("provider", { length: 20 }).notNull().references(() => mobileWalletProviders.code, { onDelete: "no action" }),
  accountId: bigint("accountId", { mode: "number" }).notNull().references(() => accounts.id, { onDelete: "no action" }),
  ledgerDate: date("ledgerDate").notNull(),
  openingBalance: numeric("openingBalance", { precision: 15, scale: 2 }).notNull(),
  totalInflow: numeric("totalInflow", { precision: 15, scale: 2 }).default("0.00").notNull(),
  totalOutflow: numeric("totalOutflow", { precision: 15, scale: 2 }).default("0.00").notNull(),
  totalFees: numeric("totalFees", { precision: 15, scale: 2 }).default("0.00").notNull(),
  closingBalance: numeric("closingBalance", { precision: 15, scale: 2 }).notNull(),
  transactionCount: integer("transactionCount").default(0),
  notes: text("notes"),
  baseCurrency: varchar("base_currency", { length: 3 }),
  baseClosingBalance: numeric("base_closing_balance", { precision: 15, scale: 2 }),
  enteredBy: bigint("enteredBy", { mode: "number" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  uniqueProviderLedger: uniqueIndex("idx_wallet_ledger_provider_date").on(table.locationId, table.provider, table.accountId, table.ledgerDate),
}));

export type MobileWalletDailyLedger = typeof mobileWalletDailyLedger.$inferSelect;
export type InsertMobileWalletDailyLedger = typeof mobileWalletDailyLedger.$inferInsert;

export const mobileWalletReconciliation = pgTable("mobile_wallet_reconciliation", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }).notNull(),
  locationId: bigint("locationId", { mode: "number" }),
  provider: varchar("provider", { length: 20 }).notNull().references(() => mobileWalletProviders.code, { onDelete: "no action" }),
  txnDate: date("txnDate").notNull(),
  orphanCount: integer("orphanCount").default(0),
  orphanTotal: numeric("orphanTotal", { precision: 15, scale: 2 }).default("0.00"),
  matchedCount: integer("matchedCount").default(0),
  matchedTotal: numeric("matchedTotal", { precision: 15, scale: 2 }).default("0.00"),
  status: statusEnum("status").default("open").notNull(),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  resolvedAt: timestamp("resolvedAt"),
}, (table) => ({
  uniqueBusinessReconciliation: uniqueIndex("idx_wallet_reconciliation_business_provider_date").on(table.businessId, table.provider, table.txnDate),
}));

export type MobileWalletReconciliation = typeof mobileWalletReconciliation.$inferSelect;
export type InsertMobileWalletReconciliation = typeof mobileWalletReconciliation.$inferInsert;

export const providerConfigs = pgTable("provider_configs", {
  id: serial("id").primaryKey(),
  locationId: bigint("locationId", { mode: "number" }).notNull(),
  provider: varchar("provider", { length: 20 }).notNull().references(() => mobileWalletProviders.code, { onDelete: "no action" }),
  accountId: bigint("accountId", { mode: "number" }).notNull().references(() => accounts.id, { onDelete: "no action" }),
  isDefault: boolean("is_default").default(false).notNull(),
  config: jsonb("config"),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  uniqueProviderConfig: uniqueIndex("idx_provider_config_loc_prov_acct").on(table.locationId, table.provider, table.accountId),
}));

export type ProviderConfig = typeof providerConfigs.$inferSelect;
export type InsertProviderConfig = typeof providerConfigs.$inferInsert;

// Partner commission tracking
export const partnerCommissions = pgTable("partner_commissions", {
  id: serial("id").primaryKey(),
  partnerId: bigint("partnerId", { mode: "number" }).notNull(),
  businessId: bigint("businessId", { mode: "number" }).notNull(),
  month: integer("month").notNull(),
  year: integer("year").notNull(),
  subscriptionAmount: numeric("subscriptionAmount", { precision: 15, scale: 2 }).default("0.00"),
  commissionPercent: numeric("commissionPercent", { precision: 5, scale: 2 }).default("20.00"),
  commissionAmount: numeric("commissionAmount", { precision: 15, scale: 2 }).default("0.00"),
  status: varchar("status", { length: 20 }).default("pending"),
  paidAt: timestamp("paidAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type PartnerCommission = typeof partnerCommissions.$inferSelect;

// Refresh tokens for session management
export const refreshTokens = pgTable("refresh_tokens", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" }).notNull(),
  tokenHash: varchar("tokenHash", { length: 255 }).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  deviceInfo: text("deviceInfo"),
  isRevoked: boolean("isRevoked").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  refreshUserIdx: index("idx_refresh_tokens_userId").on(table.userId),
  refreshTokenHashIdx: index("idx_refresh_tokens_tokenHash").on(table.tokenHash),
  refreshExpiresIdx: index("idx_refresh_tokens_expires").on(table.expiresAt),
}));

export type RefreshToken = typeof refreshTokens.$inferSelect;

// Journal Entries - Double-Entry Bookkeeping
export const journalEntries = pgTable("journal_entries", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }),
  entryNumber: varchar("entryNumber", { length: 50 }).unique(),
  entryDate: date("entryDate").notNull(),
  description: text("description").notNull(),
  reference: varchar("reference", { length: 100 }),
  sourceType: varchar("sourceType", { length: 50 }),
  sourceId: bigint("sourceId", { mode: "number" }),
  isPosted: boolean("isPosted").default(false),
  postedBy: bigint("postedBy", { mode: "number" }),
  postedAt: timestamp("postedAt"),
  isReversed: boolean("isReversed").default(false),
  reversedBy: bigint("reversedBy", { mode: "number" }),
  reversalOf: bigint("reversalOf", { mode: "number" }),
  externalId: varchar("externalId", { length: 255 }),
  externalSystem: varchar("externalSystem", { length: 50 }),
  createdBy: bigint("createdBy", { mode: "number" }),
  createdAt: timestamp("createdAt").defaultNow(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  entryNumberIdx: uniqueIndex("idx_journal_entry_number").on(table.entryNumber),
  entryDateIdx: index("idx_journal_entry_date").on(table.entryDate),
  sourceIdx: index("idx_journal_entry_source").on(table.sourceType, table.sourceId),
  businessIdx: index("idx_journal_entry_business").on(table.businessId),
}));

export type JournalEntry = typeof journalEntries.$inferSelect;
export type InsertJournalEntry = typeof journalEntries.$inferInsert;

// Journal Lines - Individual debit/credit entries
export const journalLines = pgTable("journal_lines", {
  id: serial("id").primaryKey(),
  journalEntryId: bigint("journalEntryId", { mode: "number" }).notNull(),
  accountId: bigint("accountId", { mode: "number" }).notNull().references(() => accounts.id, { onDelete: "no action" }),
  debit: numeric("debit", { precision: 15, scale: 2 }).default("0.00"),
  credit: numeric("credit", { precision: 15, scale: 2 }).default("0.00"),
  description: text("description"),
  lineNumber: integer("lineNumber"),
  createdAt: timestamp("createdAt").defaultNow(),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  journalIdx: index("idx_journal_line_entry").on(table.journalEntryId),
  accountIdx: index("idx_journal_line_account").on(table.accountId),
}));

export type JournalLine = typeof journalLines.$inferSelect;
export type InsertJournalLine = typeof journalLines.$inferInsert;

// Items - Inventory, Fixed Assets, and Services
export const items = pgTable("items", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }),
  locationId: bigint("locationId", { mode: "number" }),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  sku: varchar("sku", { length: 50 }).unique(),
  itemType: itemTypeEnum("itemType").notNull(),
  incomeAccountId: bigint("incomeAccountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  expenseAccountId: bigint("expenseAccountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  assetAccountId: bigint("assetAccountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  isFixedAsset: boolean("isFixedAsset").default(false),
  purchaseDate: date("purchaseDate"),
  purchasePrice: numeric("purchasePrice", { precision: 15, scale: 2 }),
  usefulLifeMonths: integer("usefulLifeMonths"),
  depreciationMethod: depreciationMethodEnum("depreciationMethod"),
  salvageValue: numeric("salvageValue", { precision: 15, scale: 2 }).default("0.00"),
  accumulatedDepreciation: numeric("accumulatedDepreciation", { precision: 15, scale: 2 }).default("0.00"),
  currentBookValue: numeric("currentBookValue", { precision: 15, scale: 2 }),
  disposalDate: date("disposalDate"),
  disposalValue: numeric("disposalValue", { precision: 15, scale: 2 }),
  notes: text("notes"),
  unitCost: numeric("unitCost", { precision: 15, scale: 2 }),
  unitPrice: numeric("unitPrice", { precision: 15, scale: 2 }),
  currentStock: numeric("currentStock", { precision: 15, scale: 2 }).default("0"),
  reorderLevel: numeric("reorderLevel", { precision: 15, scale: 2 }),
  taxRate: numeric("taxRate", { precision: 5, scale: 2 }),
  externalId: varchar("externalId", { length: 255 }),
  externalSystem: varchar("externalSystem", { length: 50 }),
  lastSyncedAt: timestamp("lastSyncedAt"),
  isActive: boolean("isActive").default(true),
  createdAt: timestamp("createdAt").defaultNow(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  skuIdx: uniqueIndex("idx_items_sku").on(table.sku),
  businessIdx: index("idx_items_business").on(table.businessId),
  itemTypeIdx: index("idx_items_type").on(table.itemType),
}));

export type Item = typeof items.$inferSelect;
export type InsertItem = typeof items.$inferInsert;

// Fixed Asset Depreciation Tracking
export const fixedAssetDepreciation = pgTable("fixed_asset_depreciation", {
  id: serial("id").primaryKey(),
  itemId: bigint("itemId", { mode: "number" }).notNull(),
  journalEntryId: bigint("journalEntryId", { mode: "number" }),
  periodYear: integer("periodYear").notNull(),
  periodMonth: integer("periodMonth").notNull(),
  depreciationAmount: numeric("depreciationAmount", { precision: 15, scale: 2 }).notNull(),
  accumulatedAfter: numeric("accumulatedAfter", { precision: 15, scale: 2 }).notNull(),
  bookValueAfter: numeric("bookValueAfter", { precision: 15, scale: 2 }).notNull(),
  isPosted: boolean("isPosted").default(false),
  createdAt: timestamp("createdAt").defaultNow(),
}, (table) => ({
  itemIdx: index("idx_depreciation_item").on(table.itemId),
  periodIdx: index("idx_depreciation_period").on(table.periodYear, table.periodMonth),
  itemPeriodIdx: uniqueIndex("idx_depreciation_item_period").on(table.itemId, table.periodYear, table.periodMonth),
}));

export type FixedAssetDepreciation = typeof fixedAssetDepreciation.$inferSelect;

// Revenue Categories - For FinaBill invoicing
export const revenueCategories = pgTable("revenue_categories", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }),
  name: varchar("name", { length: 100 }).notNull(),
  description: text("description"),
  incomeAccountId: bigint("incomeAccountId", { mode: "number" }).references(() => accounts.id, { onDelete: "no action" }),
  accountCode: varchar("accountCode", { length: 20 }),
  categoryType: revenueCategoryTypeEnum("categoryType").default("other"),
  externalId: varchar("externalId", { length: 255 }),
  externalSystem: varchar("externalSystem", { length: 50 }),
  isActive: boolean("isActive").default(true),
  createdAt: timestamp("createdAt").defaultNow(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()),
  deletedAt: timestamp("deletedAt"),
}, (table) => ({
  businessIdx: index("idx_revenue_category_business").on(table.businessId),
}));

export type RevenueCategory = typeof revenueCategories.$inferSelect;
export type InsertRevenueCategory = typeof revenueCategories.$inferInsert;

// Financial Reports Storage
export const financialReports = pgTable("financial_reports", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }),
  reportType: varchar("reportType", { length: 50 }).notNull(),
  periodStart: date("periodStart").notNull(),
  periodEnd: date("periodEnd").notNull(),
  reportData: json("reportData").notNull(),
  reportMetadata: json("reportMetadata"),
  generatedBy: bigint("generatedBy", { mode: "number" }),
  generatedAt: timestamp("generatedAt").defaultNow(),
}, (table) => ({
  businessIdx: index("idx_financial_report_business").on(table.businessId),
  typePeriodIdx: index("idx_financial_report_type_period").on(table.reportType, table.periodStart, table.periodEnd),
}));

export type FinancialReport = typeof financialReports.$inferSelect;

// External System Sync Configuration
export const externalSyncConfig = pgTable("external_sync_config", {
  id: serial("id").primaryKey(),
  businessId: bigint("businessId", { mode: "number" }).notNull(),
  systemName: varchar("systemName", { length: 50 }).notNull(),
  config: json("config").notNull(),
  lastSyncAt: timestamp("lastSyncAt"),
  syncStatus: varchar("syncStatus", { length: 20 }).default("idle"),
  isActive: boolean("isActive").default(true),
  createdAt: timestamp("createdAt").defaultNow(),
  updatedAt: timestamp("updatedAt").defaultNow().$onUpdate(() => new Date()),
}, (table) => ({
  businessSystemIdx: uniqueIndex("idx_sync_config_business_system").on(table.businessId, table.systemName),
}));

export type ExternalSyncConfig = typeof externalSyncConfig.$inferSelect;

// Account holders request manual renewal verification for the current billing hold.
export const accountRenewalRequests = pgTable("account_renewal_requests", {
  id: serial("id").primaryKey(),
  accountRefId: bigint("accountRefId", { mode: "number" }).notNull().references(() => customerAccounts.id),
  holdAt: timestamp("holdAt").notNull(),
  requestedBy: bigint("requestedBy", { mode: "number" }).notNull().references(() => users.id),
  paymentReference: varchar("paymentReference", { length: 255 }),
  note: text("note"),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  reviewedBy: bigint("reviewedBy", { mode: "number" }).references(() => users.id),
  reviewReason: text("reviewReason"),
  createdAt: timestamp("createdAt").notNull().defaultNow(),
  reviewedAt: timestamp("reviewedAt"),
}, (table) => ({
  pendingAccount: uniqueIndex("idx_renewal_pending_account").on(table.accountRefId).where(sql`${table.status} = 'pending'`),
  accountIdx: index("idx_renewal_account").on(table.accountRefId),
  statusIdx: index("idx_renewal_status").on(table.status),
}));
