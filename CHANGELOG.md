# Changelog

## [Unreleased]

### Documentation
- Added a [deferred design](docs/superpowers/specs/2026-12-30-genius-unification-design.md)
  for Genius ID, provisioning and the expense and approval handoff to FinaBill.
  The [queue](docs/superpowers/specs/README.md) keeps implementation behind all
  open specifications in both products, including marketing.

### Fixed
- Team now asks for the current password when you change your own password.
- Added regression coverage for business selection, API keys, journal posting
  and unposting, and staff access when a partner manages payroll.

## [1.8.2] - 2026-12-28

### Fixed
- Tighten record scoping.

## [1.8.1] - 2026-12-27

### Changed
- Demo seeding is now a local command only (`npm run seed:demo`, with
  `DEMO_USER_PASSWORD`).

### Fixed
- The migration runner stops on required failures and explicitly defers
  `0017_steep_tarantula.sql` without marking it applied. Integration coverage
  exercises installation, historical upgrades, failures and reruns.

### Fixed
- Standalone startup checks the installation identity and both job schedules
  before listening. Docker checks the actual IPv4 health endpoint. Regression
  tests cover missing prerequisites and shared retry deadlines across replicas.

### Changed
- Docker startup now requires `RUN_AP_REPAIR=true` for the one-time AP repair.
  Trial jobs wait five minutes on first start. `SUBSCRIPTION_SWEEP_UTC`
  optionally anchors sweeps and digests to UTC. Migration `0040` stores job
  deadlines across restarts. Tests cover opt-in startup, timing, overlapping
  replicas, retry, and shutdown.

### Fixed
- Controller inventory keeps owners and page revisions stable across business
  switches. Regression tests cover switched owners, accounts with only legacy
  numeric owner links, and conflicting business links.

## [1.8.0] - 2026-12-26

### Added
- `GET /api/v1/instance/controller-inventory` lets an allowlisted `instance:read`
  controller (with `X-Fina-Controller-Id`) walk owners, businesses, access state
  and priced offers across pages. Accounts with no unique active owner or an
  invalid owner contact, businesses with invalid names or unresolved account
  links, custom/unpriced plans, and offers without an explicit full-period price
  are excluded and reported in `exclusions` rather than aborting the read.
  Missing installation identity or malformed catalogue data returns `409`.
  Migration `0039_instance_identity` persists the installation UUID. Monthly
  prices are explicit offers (`<plan>:month:1:KES`); annual marketing figures
  are rounded monthly equivalents and are excluded unless an explicit full-period
  amount is supplied. Integration tests cover controller credentials, paging,
  revision changes, exclusions and conflicts.

## [1.7.2] - 2026-12-10

### Fixed
- `npm run release` no longer crashes on inherited command output
  (`execFileSync` returns null without a captured pipe).

## [1.7.1] - 2026-12-10

### Added
- `npm run release` creates the version's tag and GitHub Release with `gh`,
  as the fallback for the Release tag workflow. It refuses a dirty tree or a
  main that is not origin/main, and is a no-op when the release exists, so it
  can run after every merge while GitHub Actions is unavailable.

## [1.7.0] - 2026-12-10

### Added
- **FinaBill bridge.** Admin ▸ FinaBill bridge stores the feedback URL and
  signing secret FinaBill issues for this instance (the secret encrypted at
  rest, write-only), sends a signed test event and keeps the last 25 deliveries
  with their real HTTP result.
- **Account events reach FinaBill.** A new account created here is reported to
  the bridge as `finaflow.account.created`, so the FinaBill that resells this
  instance can create or update the matching platform account and attach the
  FinaFlow subscription.
- **Instance tools in the MCP server.** With `FINAFLOW_CONTROLLER_KEY` and
  `FINAFLOW_CONTROLLER_ID` set, the MCP adds health, account list/detail,
  users, plans, hold/resume, plan change and user status tools.

## [1.6.0] - 2026-11-21

### Added — FinaBill upsell and automatic linking
- **Daily Sales now offers FinaBill.** Owners and account admins see a "Turn
  these sales into invoices" card that opens FinaBill's signup with the FinaFlow
  business id/name and `ref=FINAFLOW`; staff roles do not see it.
- **The new FinaBill account is asked to link.** After signup, FinaBill shows
  the link prompt and, on accept, completes the Fina Connect exchange
  server-side (`autoComplete`), creating the integration on both sides without a
  second browser tab. Decline leaves both accounts unlinked.
- **The FinaBill integration card offers account creation** for owners/admins
  ("Create a FinaBill account"); an already-connected business is told to
  disconnect first.
- `connect.signupLink`, a bounded `ttlMinutes` for connect sessions, and
  `autoComplete` on the partner approval. The signup referral helper is tested
  (5/5) alongside the pure URL builder (4/4).

## [1.5.1] - 2026-11-21

### Fixed — Insights ▸ Budgets is reachable again
- **The Budgets item was hidden for every role.** The sidebar and the `/budgets` route required `budgets:view`, while the server defined only `budget:manage` and filtered every stored permission through `Object.values(PERMISSIONS)`. `budgets:view` could therefore never appear in `user.permissions`, and the nav filter removed the item for owners, admins, managers and viewers alike.
- **The permission now exists and viewers can read.** The server catalogue defines `budgets:view` and grants it to owner/admin/manager/viewer. `budgets.listByYear` and `budgets.get` accept `budgets:view` **or** `budget:manage`; create, update, lock, archive and the fiscal-year write still require `budget:manage`.
- **Custom role rows keep working.** Users who already hold `budget:manage` see the page even when their business has a `role_permissions` row that predates this permission, because the nav, route guard and read procedures all accept either value.
- Tests: `api/__tests__/budgets-router.test.ts` gains a viewer case pinning read access and the write refusal (18/18).

## [1.5.0] - 2026-11-21

### FinaBill instance control

#### Added
- Instance-control API at `/api/v1/instance` for a sibling FinaBill deployment: health, account list/detail, hold/resume, plan change, user list/status, and the plan catalogue. Reads need `instance:read`; mutations need `instance:manage`.
- `instance_controllers` allowlist (migration `0038_instance_controllers`) with `fic_` keys stored as SHA-256 hashes, one-time display, rotation, revocation and soft deletion. The controller ID is the FinaBill account ID; a key is only accepted when `X-Fina-Controller-Id` matches the same row.
- **Admin ▸ FinaBill controllers** in the superadmin workspace: create a controller for a FinaBill account ID, choose read or read/manage scopes, copy the key once, rotate, revoke or delete. Backed by `admin.controllers.*`.
- Hold and resume map to the existing billing hold (`billingHoldAt`), so owners/admins fall back to billing-only access and other users and business API keys are blocked. Plan changes apply the plan's limits to the account and every business under it.
- Every controller mutation writes an `instance_control` audit row with the supplied reason; controller management writes `instance_controller` rows. Responses never include password hashes, sessions or keys.

### Security
- A tenant `fna_` key cannot call the instance API — it is rejected at the `fic_` prefix check. Unknown, revoked and deleted controllers are a flat `401`; a missing scope is `403`.
- The internal platform account (`SUPER_ADMIN_ACCOUNT`) is protected from hold, resume and plan changes.
- Instance routes inherit the v1 integration limiter and the no-cookie/no-CSRF machine-to-machine path.

### Docs
- New [instance-control API](/docs/instance-api) guide, `instance:read` / `instance:manage` in the authentication guide, and the `/instance/*` paths and schemas in the OpenAPI reference.

### Tests
- `api/__tests__/admin-controllers.test.ts` pins one-time key exposure, hashing, rotation, revocation, audit rows and the superadmin gate; `api/__tests__/instance-control.test.ts` covers the instance endpoints.

## [Unreleased] — Integrations catalog

### Added
- Integrations page at `/integrations`: category filters with counts, search, and a card per connection with its live state.
- Adapter-backed systems (FinaBill, Glomish) show real connection status and can be paused or resumed; ERPNext, QuickBooks, Xero, the API, M-PESA import, bank statements and Fina Connect link to the page that configures them.
- Sidebar entry under Workspace, gated on `integrations:manage`.

### Fixed
- The Pay bills action is visible to anyone with `bills:pay`, not only roles that can also create bills.

### Tested
- TypeScript check, production build, and 248 tests passed.

## [Unreleased] — Billing, payroll and calendar follow-ups

### Fixed
- Admin "Set password" can now be opened without first typing a support reason; the reason is captured in the form and still audited.
- Logging out no longer flashes restricted menus (e.g. Budgets) for a frame while the session clears.
- Payroll periods in `processing` can be reversed back to `open` when no payment has been recorded, discarding the generated bill.

### Added
- Bills: pay several bills in one run, choosing which bills and how much of each — the same selective, partial-payment flow payroll has.

### Changed
- Calendar: event rows are now compact single-line entries in one bordered list per month instead of a card each, and the overdue/due-soon/outstanding summary is a slim strip.

### Tested
- TypeScript check, production build, and 248 tests passed.

## [Unreleased] — Payroll: casuals, partial payment and reversal

### Added
- Casual and hourly pay: a daily rate times the days worked, edited per payroll entry.
- Partial and selective payroll payments: pay a subset of staff, any amount, across several runs, each recorded separately.
- Reverse any individual payment, which mirrors its ledger entries, restores the account balance, and reopens the balance owed.
- A payments list per period showing each disbursement, its method, date and reversal state.

### Fixed
- Processing a payroll no longer pulls in every active employee at the location; only people explicitly assigned to the period are processed.
- Removing someone from a period now sticks, and is blocked once they have been paid.
- Housing levy is tracked separately from advances, so the levy payable is no longer overstated by advance deductions.
- Payroll settlement state is per entry (unpaid / part paid / paid) instead of a single period-level flag.

### Tested
- TypeScript check, production build, and 248 tests passed.

## [Unreleased] — Public navigation and product positioning

### Added
- Shared public header and footer (`SiteHeader`, `SiteFooter`) used by the landing page, the mobile money agents solution page and every free statement tool.
- Labelled Product, Solutions and Free tools menus with descriptions, plus an organised four-column footer.
- Landing page sections for the problem, what Finaflow is, audiences, decisions and integrations — each tied to shipped capability.

### Changed
- Repositioned the landing page around financial operations clarity for African businesses rather than a generic cashflow tool.
- Listed ERPNext, QuickBooks and Xero as available integrations (reached through FinaBill) instead of labelling ERP as roadmap.
- Grouped the in-app sidebar into Operations, Money, Insights and Workspace sections, and mirrored the grouping in the mobile menu.
- Added Businesses and Locations to the in-app navigation.

### Tested
- TypeScript check, production build and 232 source tests passed; lint clean on all touched files.

## [Unreleased] — Admin workspace and password-change recovery

### Added
- Reshaped `/admin` around an overview, customer directories, support tools and a security-report queue.
- Added audited manual password setting with in-app and email alerts, a one-time report link, and self-service recovery.
- Account administrators' password changes now use the same security-notice flow.
- Added a migration for password-change incidents and credential-change timestamps.

### Fixed
- Sign-in now recognizes exact stored account IDs containing punctuation before trying the normalized form.
- Password resets consume tokens atomically, verify the new hash, revoke refresh tokens, and show the account ID and username needed to sign in.
- New passwords must contain at least eight characters across account creation and password-change flows.
- Existing sessions are invalidated when a password changes; admin password setting reports email delivery and sign-in eligibility.

### Tested
- TypeScript check, build, and admin workspace tests passed. Database-backed integration tests were added but could not run without local PostgreSQL.

## [Unreleased] — Merge main into dev

### Changed
- Preserved both branches' changelog entries when resolving the merge conflict.

## [Unreleased] — Version 1.4.0

### Changed
- Bumped the application minor version from 1.3.0 to 1.4.0.

## [Unreleased] — Co-operative Bank and Family Bank statements

### Added
- Added Co-operative Bank and Family Bank PDF detection, transaction parsing and analysis, including wrapped descriptions and Family Bank hashed contacts.
- Shortened hashed contacts in statement displays while retaining full identifiers in parsed data and exports.
- Warn when printed opening and closing balances do not reconcile with parsed movements.

### Tested
- Synthetic bank parser tests and direct parsing of both supplied PDFs; printed transaction totals match.
- TypeScript check and targeted lint.

## [Unreleased] — Super-admin recovery browser verification

### Fixed
- Keep the plan assignment selector aligned with the selected account's loaded plan.

### Verified
- Confirmed held-owner recovery, pending renewal review, admin restoration, and fresh owner access in the narrow browser viewport.

## [Unreleased] — Super-admin workspace browser QA

### Fixed
- Show “Search users” in the user directory instead of “Search customers.”

### Verified
- Checked all six admin sections and URL-backed account search/selection in a narrow in-app browser viewport.

## [Unreleased] — Super-admin account support and billing recovery

### Added
- Responsive admin workspace with account and user directories, URL filters, account support actions, renewal review, and audit history.
- Transactional account billing holds, standard plan and trial adjustments, individual user status controls, and manual renewal requests.
- Billing recovery page for eligible account holders and shared access enforcement for platform features and integrations.
- Migration `0035_admin_support.sql` for account holds and renewal review records.

### Fixed
- Completed sessions remain included in login analytics; aggregate counts return numbers.
- Owner broadcasts link notifications to their history and report actual email outcomes.

## [Unreleased] — Admin SMTP draft preservation

### Fixed
- Keep SMTP form values when saving fails; clear them after a successful save.

## [Unreleased] — MCP setup guide and credentials

### Added
- **`/docs/mcp`** — a step-by-step MCP setup guide covering key creation, build, environment variables, Claude Desktop, Cursor, OpenCode and generic stdio clients, verification, example prompts, safety and troubleshooting.
- **MCP card in Settings → Integrations** — explains the integration, links to the guide and creates a key with the MCP scope preset in one click.
- **MCP environment block** — after creating a key, Settings shows the exact `FINAFLOW_BASE_URL` and `FINAFLOW_API_KEY` values with a copy button.
- **Granular scope catalog** — the API key dialog now lists real `resource:action` scopes with descriptions, a read-only shortcut, and an MCP preset covering accounts, suppliers, categories, bills, expenses, sales, statements and subscriptions.
- **Docs hub card** — `/docs` now links to the MCP guide, and the docs header includes an MCP link.

### Fixed
- **Coarse key presets** — the old `sales` and `expenses` options were not valid scopes and granted nothing. The dialog now sends granular scopes.
- **Docs code blocks** — fenced code in markdown docs is rendered as escaped `<pre><code>` blocks instead of being wrapped in paragraphs or having backticks mangled.

### Tested
- `api/__tests__/docs-pages.test.ts` — **18 pass**, including `/docs/mcp`, configuration parameters, code-block rendering and navigation.
- `npm run typecheck`, `npm run lint` (0 errors), `npm run build`.

## [Unreleased] — M-PESA analysis parity with bank statements

### Added
- **Consolidated M-PESA analysis** — the public M-PESA tool now combines every uploaded PDF or CSV into one deduplicated view, with per-file coverage, reconciliation and balance continuity instead of a per-file summary.
- **Full M-PESA reports** — the same PDF analysis, 13-sheet Excel workbook and CSV bundle as the bank tool, using grouped parties in the PDF and both exact and grouped sheets in downloads.
- **Complete M-PESA sections** — every month, contact, category, fee type, recurring payment, paybill/till shortcode and anomaly is included; the money-in source list now uses the consolidated analysis rather than a per-file top-20.
- **In-app statement detail** — signed-in statement detail now renders the full consolidated analysis panel for M-PESA and bank imports, not just the compact summary.
- **M-PESA categorization depth** — supplier/building-material merchants now map to `supplies`, and merchant rules apply to all outbound M-PESA rows rather than only paybills and tills.

### Changed
- **Provider-aware coverage** — coverage tables and report sheets label the source as `M-PESA`, `Airtel Money`, `SasaPay` or the bank name, and use the M-PESA mobile number/customer name as the account identity.
- **M-PESA JSON** — includes the consolidated analysis alongside the per-file payload.

### Tested
- `shared/statements/__tests__/consolidate.test.ts` and `mpesa.test.ts` — **35 pass**, including M-PESA consolidation, deduplication, provider identity and money-in channels.
- `npm run typecheck`, `npm run lint` (0 errors), `npm run build`.

## [Unreleased] — Statement tagging, bill linking and subscriber reports

### Added
- **Stored statement analysis** — `GET /api/v1/statements/imports/{id}/analysis` rebuilds the consolidated analysis, coverage and all report sheets from the rows already stored. Categories come from the database, so manual or AI tagging is reflected without re-importing.
- **Transaction tagging** — `POST /api/v1/statements/transactions/tag` tags up to 500 rows at once and `PATCH /api/v1/statements/transactions/{id}/category` tags one row. Clearing a tag is `categoryId: null`; `rememberMerchant` learns a category rule.
- **Bill linking** — `POST /api/v1/statements/transactions/{id}/link-bill` matches an imported transaction to a bill. It records the link only by default; `postPayment: true` also posts the payment through the same accounting path as the app.
- **Subscriber report downloads** — statement detail now rebuilds the live analysis and offers the same PDF, 13-sheet Excel workbook and CSV bundle as the public tool, with the existing row export still available.
- **Inline tagging in statement detail** — the category column is editable, and saving a category refreshes both the row list and the live analysis.
- **MCP tagging and linking tools** — `analyze_statement_import`, `tag_statement_transactions` and `link_transaction_to_bill` bring the MCP server to 32 tools.

### Changed
- **Grouped party references** — grouped money-in/out tables now remove separated KCB references such as `F T26083` and mixed letter/digit codes such as `WNCTR416`, so `COAST META LS TRADERS LIMITED F T26285` rolls up to `COAST META LS TRADERS LIMITED`.
- **Cash narration grouping** — every `CASH WITHDRAWAL …` narration groups under `CASH WITHDRAWAL` (and `CASH DEPOSIT …` under `CASH DEPOSIT`), while exact-name views and exports keep the full narration.

### Tested
- `shared/statements/__tests__/group.test.ts` — **5 pass**, covering the `COAST META` references and cash-withdrawal narrations.
- `api/__tests__/statements-v1.test.ts` — **11 pass**, including live analysis after tagging, bulk tagging, tag clearing and bill linking.
- `api/__tests__/v1-writes.test.ts` — **3 pass**, including bill payments attributed to a real user, category archiving and daily-sales detail/delete.
- `mcp` — typecheck and build pass; tool registration verified with **32 tools**.
- OpenAPI YAML parses with **34 paths**.

## [Unreleased] — Public statement analysis API and MCP brief

### Added
- **`POST /api/v1/statements/analyze/full`** — stateless public analysis for one or more PDF/CSV statements. Returns a consolidated analysis, per-file coverage, every Excel report sheet as JSON, optional deduplicated transactions, a data dictionary and warnings. Requires `statements:read`; no location or database write is needed.
- **`GET /api/v1/daily-sales`** — read daily sales with date/location/batch filters, pagination and payment-channel rows. Adds the `sales:read` scope and grants it to legacy `read` aliases and Fina Connect defaults.
- **`GET /api/v1/bills/{id}`** — bill detail with line items, supplier, paid amount and balance.
- **Bill payments** — `GET/POST /api/v1/bills/{id}/payments` records payments through the same accounting path as the app.
- **Account detail/update** — `GET/PATCH /api/v1/accounts/{id}` for operational accounts and bank accounts.
- **Statement relinking** — `POST /api/v1/statements/imports/{id}/link-account` links every imported row to a bank account.
- **Category archive** — `DELETE /api/v1/categories/{id}`.
- **Daily sales detail/delete** — `GET/DELETE /api/v1/daily-sales/{id}`.
- **MCP server scaffold** — `mcp/` is a standalone TypeScript MCP package with 29 tools covering reads, statement analysis and confirmed writes. `docs/mcp-server.md` documents transports, tools, resources, prompts, safety, testing and the tax-agent roadmap; `docs/mcp-tools.json` is the tool manifest.
- **API gap audit** — `docs/api-reference/gap-audit.md` maps current coverage and prioritises the remaining expense-write, tax-record, attachment, webhook and report APIs.

### Tested
- `shared/statements/__tests__` — **65 pass**.
- `api/__tests__/statements-v1.test.ts` — **9 pass**, including JSON/multipart public analysis, report sheets, scope enforcement, statement-to-account linking and account detail/update.
- `api/__tests__/integration-finabill.test.ts` — **10 pass**, including daily-sales read with payment channels.
- `mcp` — typecheck and build pass; tool registration verified with **29 tools**.
- `npm run typecheck`, `npm run lint` (0 errors), OpenAPI YAML parse (30 paths).

## [Unreleased] — Bank statement import (KCB)

### Added
- **Bank statement converter** — public `/tools/bank-statement-converter` accepts one or more bank PDFs, runs entirely in the browser, and downloads a consolidated PDF, multi-sheet Excel workbook, CSV bundle, transactions CSV or JSON with a running balance. KCB online statements are supported today; the parser is profile-based so more banks can be added without changing the tool.
- **Bank import in Wallets** — the Wallet Import dialog now has **M-PESA / Bank / SMS** tabs. The Bank tab accepts KCB PDFs, optionally links rows to a bank account, and uses the same preview, duplicate detection, category suggestions, statement history and undo flow as M-PESA imports. Bank statements are stored under the generic `bank` provider.
- **Bank statement analysis** — candidate bank rails (bank transfers, cash deposits/withdrawals, cheques, interest, salary, standing orders, loans) and `moneyIn.byChannel` now work for bank rows too. KCB's oldest-first row order is handled explicitly for opening/closing balances, daily balances and balance continuity.
- **Consolidated analysis & multi-format export** — the public bank tool now combines every uploaded statement into one deduplicated view, with per-file coverage and reconciliation, cross-file duplicate detection, all calendar months, all contacts, all categories and full fee/recurring tables. It does this for a single upload too. Exports include a detailed PDF, a multi-sheet Excel workbook and a ZIP of one CSV per report section.
- **Party grouping** — money-in and money-out tables have an **Exact names / Grouped party** option. Grouping strips leading single-letter prefixes, phone fragments and transaction codes so variants such as `G BAMBURI… FT2604`, `Y BAMBURI… FT2604` and `H BAMBURI… FT2604` roll up to `BAMBURI CE MENT PUBLIC LIMITED`; the same applies to ALPHA META LS and similar parties. Exact names remain available in both the UI and exports.
- **KCB reference parsing** — bank rows now carry the account reference (e.g. `8048732`), channel (`M-PESA`, `LipaNa KCB`, `Cheque`, `Bank to Mobile`), transaction code (e.g. `UC14C8A98C`) and counterparty phone (`254703368683`). When no party name is printed, the phone is used as the contact so repeat payers aggregate.
- **KCB counterparty cleanup** — extraction now removes KCB reference codes and phone prefixes, so top contacts group by real counterparty/agent instead of creating thousands of false unique strings.
- **BOM-tolerant PDF detection** — bank exports that prepend a UTF-8 BOM before `%PDF` are accepted by both Node and browser extractors.

### Tested
- `shared/statements/__tests__` — **65 pass**, including consolidation, cross-file deduplication, full contact lists, grouped parties, Excel/CSV sheet generation, KCB field extraction and BOM handling.
- Browser end-to-end: two real KCB statements converted together into **6,620 transactions** across **5 calendar months**. Exact and grouped tables rendered; `BAMBURI CE MENT PUBLIC LIMITED` and `ALPHA META LS` grouped correctly. Downloads verified: **8-page PDF**, **13-sheet Excel workbook**, and a **13-file CSV ZIP bundle**.
- Four real KCB statements individually: **3,332 / 3,288 / 2,741 / 3,121 transactions**, every one reconciled to the printed footer at **0.00 in / 0.00 out**, with **0 unexplained balance steps**.
- `npm run typecheck`, `npm run lint` (0 errors), production build.

### Notes
- Scanned/image bank statements are not supported yet.
- The statement PDFs and account details used for validation are not committed.

## [Unreleased] — M-PESA negative paid-out amounts

### Fixed
- **Negative paid-out values** — statements that print the Paid Out column with a minus sign (for example `-108.00`) are normalised to positive magnitudes at the parser boundary. This removes the public converter failure `[DecimalError] Invalid argument: -108.00` caused by `signed()` producing `--108.00`, and makes parsed totals reconcile with Safaricom's summary. Analysis also normalises any older stored rows that still carry the sign, so existing imports do not crash.
- **Inbound bank/business payments** — `Small Business Payment to Customer` and `Transfer from Bank` rows arriving with `direction = in` are classified as received money instead of `other`.

### Added
- **Money-in by source** — `StatementAnalysis.moneyIn.byChannel` groups operating inflows into agent deposits, received money and other channels with count, total and share. The statement analysis panel and the public converter show the mix; on the reference statement agent deposits are **72.45% (KES 19.27M)** of KES 26.60M total inflow.

### Tested
- `shared/statements/__tests__/mpesa.test.ts`, `analysis.test.ts`, `delimited.test.ts` — **42 pass**, including a negative-paid-out fixture and a legacy-row analysis regression.
- Reference statement: **1,945 rows**, totals **KES 26,598,949.00 in / KES 26,176,619.01 out**, reconciliation diff **0.00 / 0.00**.
- `npm run typecheck` and `npm run lint` — clean (0 errors).

## [Unreleased] — Profile Account ID

### Added
- **Account ID on Profile** — the Account Details card now shows the sign-in Account ID for your own profile and when viewing another user, with a copy button. Previously the ID was only visible from the business details page. File: `src/pages/Profile.tsx`.

### Tested
- `src/pages/__tests__/Profile.account-id.test.tsx` — **3 pass** (own profile, viewed profile, missing ID).
- `npx tsc -b` and `npx eslint` on the touched files — clean.

## [Unreleased]

### Added
- **Returning-user login** — the login page remembers up to three accounts used on the browser and opens straight on the username/password step for the most recent one, with the account chip acting as a **Change** button and the account-ID step listing recent accounts as quick picks. Storage is defensive: private mode, quota errors or malformed data fall back to the normal flow. Files: `src/lib/recent-accounts.ts`, `src/pages/Login.tsx`.
- **Email-based account lookup** — the Account ID field now also accepts the email a user registered with; `localAuth.lookupAccount` resolves it case-insensitively (via `users.accountId`, then `customer_accounts`, then the user's first active business) before showing the credentials step. Files: `api/local-auth-router.ts`, `src/pages/Login.tsx`.

### Tested
- `src/lib/__tests__/recent-accounts.test.ts` (6), `src/pages/__tests__/Login.test.tsx` (9), `src/pages/__tests__/Login.remembered-account.test.tsx` (3) — **18 pass**.
- `api/__tests__/local-auth-scope.test.ts` email lookup and unknown-email tests — pass against the test database.
- `npx tsc -b` and focused `npx eslint` on all touched files — clean.

## [1.3.0] - 2026-10-18

### Fixed
- **CI typecheck** — added the missing `@radix-ui/react-slider` dependency, typed the v1 `requestId`, defaulted an optional `saleDate` before ingestion, guarded the connect-session id, and corrected the docs-test module type and an ambiguous Drizzle `returning()` in the integration service.
- **CI lint** — cleared the repository-wide unused imports/variables across API tests, routers, budget/debt UI and scripts, and fixed the React Compiler memo dependency in `PartnerDashboard`, so `npm run lint` exits clean.
- **CI test database** — `api/test/setup.ts` now applies `0009_wallet_data_quality_and_partial_unique.sql`, so a fresh CI database has the partial unique index and re-import-after-undo behaves like production.
- **CI lint** — cleared the repository-wide unused imports/variables in API tests, routers, budget/debt UI and scripts, and fixed the React Compiler memo dependency in `PartnerDashboard`, so `npm run lint` exits clean.

### Added
- **Statement analysis & exports (P2)** — the stored analysis now covers every published block: summary, balance continuity, categories, fees, money in/out, financing, top contacts, recurring, monthly/weekly breakdown, daily balance, distribution, time of day, day of week, reversals, pay bills & tills, anomalies and statement-summary reconciliation. The Statements tab opens a detail view with the analysis, imported rows and CSV/XLSX/JSON export (UTF-8 BOM, hide-charges, date format, PII masking; XLSX includes all analysis sheets). The import review now lets you **untick rows** and **change category** per row before importing; post-import category editing supports “remember this merchant”, backed by `wallet_category_rules`, with a remembered-merchants list and delete. Files: `shared/statements/analyze/**`, `shared/statements/export/**`, `api/lib/statements/{export-service,export-xlsx}.ts`, `src/components/statements/{StatementDetail,StatementAnalysisPanel,CategoryCell}.tsx`.
- **M-PESA CSV imports** — M-PESA statement CSV exports now run through the same pipeline via the RFC-4180 `delimited.ts` adapter (quoted commas/newlines handled). The free converter also accepts CSV. Paybill PDFs capture the printed Transaction Type and Other Party columns (real paybill-owner sample still needed for sign-off).
- **Statement REST API (P3)** — `/api/v1/statements/parse`, `/analyze`, `/import`, `/imports`, `/imports/{id}` and `/imports/{id}/export` with `statements:read` / `statements:write` scopes, a 20/min parse limiter, audit logging and OpenAPI documentation (`docs/api-reference/openapi.yaml`, `docs/statements.md`). Parse accepts JSON base64 or multipart; import supports 1–12 files with per-file passwords/overrides.
- **Free no-upload converter (P4)** — public `/tools/mpesa-statement-converter` parses statements entirely in the browser (pdf.js worker) and downloads CSV/JSON; `/tools/mpesa-to-excel` and `/tools/mpesa-for-accountants` guide pages; Home “M-PESA tools” dropdown and mobile links; a shared tools header with a visible **Back to home** control. The converter code-splits pdf.js and loads it only on conversion, and tools routes plus the app root now have error boundaries, so a module failure shows a message instead of a white page.
- **Audit DOWNLOAD action** — migration `0034_audit_download_action.sql` adds the value already declared in the schema, so export/download audit rows persist instead of failing.

### Tested
- Shared statement suite **43/43**, statement router **6/6**, v1 statement API **6/6**, wallet router **26/26**.
- Production build green; Playwright browser runs against the real 77-page statement (PDF **and** CSV): **2,371 transactions**, CSV download with UTF-8 BOM, zero console/page errors, on both dev and `vite preview`.
- Mobile (390px) and desktop verified: tools menu, Home M-PESA tools menu, visible back link.

### Added
- **Statement import (P1, M-PESA PDF)** — the Wallet **Import** button now opens two tabs: **Statement** (default) and **SMS** (the existing paste flow, unchanged). Statement import accepts 1–12 password-protected M-PESA PDFs, parses them in memory (pdf.js), shows period/totals/duplicate counts and best-effort category suggestions, then imports rows into `mobile_wallet_transactions`. Files and passwords are never stored. Migration `0033_statement_imports.sql` adds `statement_imports`, `wallet_category_rules`, and `categoryId` / `classificationSource` / `classificationConfidence` / `statementImportId` on wallet rows. Service: `api/lib/statements/{service,categories}.ts`; router: `api/statements-router.ts` under `wallet.statements.*`; UI: `src/components/statements/*` and `src/pages/Wallet.tsx`.
- **Statement history and safe undo** — new **Statements** tab lists imports with period, rows, imported/skipped/duplicates and status. Undo soft-deletes only that import’s wallet rows and refuses when any row is linked to an expense or bill.
- **Best-effort categorisation** — statement rows carry a canonical category key resolved against the business’s existing expense categories via name aliases (`Bank Charges & Fees`, `Utilities`, `Airtime/Data`, `Food Supplies`, `Fuel`, `Transport & Delivery`, …). Unmatched rows stay with **no category** (no “Miscellaneous” dumping, no category creation). The `wallet_category_rules` table is in place for learned merchant overrides.

### Fixed
- **Daily ledger counted every positive amount as inflow** — `wallet.dailyLedger.create` ignored `direction`; it now splits inflows/outflows correctly (regression test included).

### Tested
- `shared/statements` + statement router + wallet router — **61/61 pass**, including import/dedupe, linked-row undo refusal, tenant scoping, category resolution and the ledger direction regression.
- Real 77-page statement through the new preview service: **2,371 rows**, **786,098.76 in / 782,565.53 out** (matches the statement summary), **5,272.74 fees**.

### Added
- **Statement import foundation (P0, M-PESA)** — provider-agnostic parser core that extracts M-PESA statement PDFs in-process (pdf.js), reconstructs rows from positioned text, groups same-receipt legs (charge/Fuliza), links them, and produces canonical transactions with best-effort category hints. Validated against a real 77-page statement: **2,371 rows**, **786,098.76 in / 782,565.53 out**, matching the statement’s own summary to the cent, **5,272.74** in fees. Files: `shared/statements/**`, `scripts/inspect-statement.ts`; aliases in `tsconfig.app.json`, `tsconfig.server.json`, `vite.config.ts`, `vitest.config.ts`; `pdfjs-dist@5.4.624`. No user-visible change yet.
- **Local statement diagnostics** — `npm run inspect:statement -- <pdf> [password]` prints row counts, totals, rail/category breakdowns and balance-continuity diagnostics without persisting the file.

### Tested
- `npx vitest run shared/statements` — **28/28 pass** (row reconstruction, date/time split, wrapped details, receipt groups, Fuliza links, summary reconciliation, amount/date edge cases).
- `npx eslint` on `shared/statements/**` and `scripts/inspect-statement.ts` — exit 0; focused `tsc --noEmit` — 0 errors.

### Added
- **Bill-mode subscriptions accrue on the due date (default posting mode)** — new subscriptions default to `postingMode = 'bill'`. The daily sweep now materializes, for each due cycle, a **pending bill** tagged `externalSystem='subscription'` / `externalId='<subscriptionId>:<cycleDueDate>'` plus the accrual ledger (expense debit / AP credit, mirroring `bills-router.create`), a `subscriptionPayments` row with `confirmed=false`, a "Bill created" notification, and advances the schedule. Marking paid **settles** that bill (AP debit / cash credit) instead of creating a second one; paying before the due date accrues and settles in one step. Migration `0032_subscription_posting_default_bill.sql`.
- **Posting mode is explicit in the subscription popup** — the detail tile now reads "Posting mode" with the mode name (Create bill / Create expense / Reminder only) and a one-line explanation of what it does. Cards show **"Unpaid bill for <date>"** when a materialized cycle is outstanding.
- **Bills vs subscriptions separation** — subscription-generated bills are tagged (`externalSystem='subscription'`) and excluded from the Calendar's bill stream (the subscription event already represents the charge), so "subscriptions + bills" totals never double count. They remain in Bills/AP, where they belong.

### Fixed
- **Bill-mode posting was not balanced** — it created a bill already marked paid at payment time, debiting AP without ever crediting it (and recognising no expense). Bills now accrue first (expense/AP) and settle later (AP/cash).
- **Auto-detected payment accounts threw a 500** — `payBill` (and the expense auto-detect) filtered `accounts.type = 'bank'`, which is not a valid enum value (`bank_account` is); bank/card payments with "Auto-detect" failed. Both maps now use `bank_account` / `mpesa` / `wallet` correctly.
- **Ledger balance signs ignored account nature** — subscription postings applied debit=+ blindly, which is wrong for liability accounts (an AP credit increased nothing); natural-balance rules are now applied (asset/expense debit-natural, liability/equity/revenue credit-natural).
- **Settlement could target a different AP account than the accrual** (legacy duplicate AP rows) — settlement now passes the deterministic `ensureSystemAccount` AP id to `payBill`.
- **Mark paid targeted the next cycle after materialization** — it now settles the outstanding pending cycle ("Settling the bill for cycle …") and only pays ahead when nothing is pending.
- **Settlement without a resolvable funding account silently skipped the cash leg** — now rejected with "Select a funding source: no <method> account exists for this branch."

### Tested
- Subscription suites green after the change (**router 24, sweep 8, v1 5, digest 2, math 60, migration tests 19**), incl. new coverage for bill default + accrual entries, sweep materialization (pending bill, linked pending payment, schedule advance, replay-safe), calendar exclusion of subscription bills, and ledger/AP balance assertions. Browser-verified end-to-end: default bill mode → materialized pending bill (`BILL-SUB-0002`, 2,500) → "Unpaid bill for 17 Oct 2026" → settle → expense +2,500, AP net 0, cash −2,500, bill paid, card green with "Last paid".

### Added
- **Paid-state affordance on subscriptions** — "Mark paid" is now **green with a check** when a payment exists and the subscription isn't overdue, and **red** otherwise ("never paid or overdue"); the card and the detail popup both show `Last paid <date>` / `Not paid yet`. Backed by a new `lastPaidDate` field on `subscriptions.list`/`get`. Files: `src/pages/Subscriptions.tsx`, `api/subscriptions-router.ts`.
- **Pay-ahead confirmation in the Mark-paid dialog** — the dialog now states exactly which cycle is being paid and requires an explicit **Pay early** tick when the cycle is further ahead than the pay-ahead window; the submit stays disabled until ticked.

### Fixed
- **A subscription could be marked paid again in the same period** — after a payment the schedule advances, so a second click silently paid the *next* cycle (observed in the dev data: a yearly Figma subscription paid twice 62 seconds apart, jumping two years). `recordPayment` now rejects cycles further ahead than the pay-ahead window (default 7 days, or the subscription's notify window) unless `allowEarly` is passed explicitly; renewals and API integrations can still prepay deliberately. `api/lib/subscription-service.ts`, `api/subscriptions-router.ts`, `api/routes/v1/subscriptions.ts`.
- **Duplicate expense categories in every category dropdown** — `seedAccountingData` reused `onConflictDoNothing()` but `expense_categories` has no unique `(businessId, locationId, name)` constraint, so each seed run inserted a fresh 12-category set (the dev DB had 6 copies of each name, 72 rows). Seeding is now idempotent, a new `scripts/dedupe-expense-categories.ts` (dry-run by default, repoints FKs, soft-deletes duplicates) cleaned the existing 60 duplicates, and `expenses.categories` no longer returns a legacy global (businessId NULL) category that collides by name with the business's own row. Affects the Subscriptions form and the Expenses page alike.
- **Oversized calendar list rows** — timeline event cards and the bill priority queue now use tighter padding and smaller icon boxes (~70px rows instead of ~145px).
- **Legacy global categories shadowing business categories** — see the category fix above (`api/expenses-router.ts`).

### Tested
- Subscription suites re-run green after the changes (**104 tests** across math/router/v1/sweep/calendar/page), including new coverage for the pay-early guard (second same-period payment rejected; `allowEarly` allowed; `lastPaidDate` exposed) and the paid/unpaid button colours. Browser-verified: compact calendar rows, green/red Mark-paid states on cards and in the detail popup, pay-early dialog with disabled submit, and 15 deduplicated categories.

### Added
- **Calendar statistics panel (Wallos `calendar-monthly-stats` parity)** — the calendar view now shows a **Statistics** block with three cards for the current month (Active Subscriptions · Total Cost · Amount due this month) plus the over-budget warning bar when a `budgetPlans` budget exists. Backed by a new per-month `monthStats` block on `subscriptions.stats` (`month`, `dueCount`, base-currency `total`, payment-netted `amountDue`, `budget`). Files: `api/subscriptions-router.ts`, `src/pages/Calendar.tsx`.

### Fixed
- **Subscription amounts rendered as KES regardless of currency** — calendar event rows hard-coded `formatKES`, so a USD subscription showed "KES 144.00". Event rows now render in the subscription's own currency (`formatEventMoney`), e.g. "USD 144.00".
- **Mixed-currency totals in the calendar month strip** — the strip summed raw event amounts across currencies (144 USD + 8,000 KES read as 9,344). It now uses the base-currency `monthStats` figures (real FX conversion), and the due count comes from the same source so the count and total always agree.
- **Dashboard subscription card hid overdue renewals** — `subscriptions.stats.upcoming` only covers 0–30 days, so an overdue subscription showed as "Due this week: 0" while its OVERDUE badge styling sat unused. `stats` now returns a separate `overdue` list and the card surfaces it ("1 overdue · Due this week: 0"), listing overdue rows first.
- **Stats KPI "paused/cancelled" count excluded one-time subs** — a cancelled one-time subscription showed as "0 paused/cancelled" next to a visible cancelled card; the count now includes them (savings still exclude one-time, which is correct).
- **Invalid date literal in month statistics** — the stats query used a `-31` upper bound (`2027-02-31`), which Postgres rejects with `22008`; replaced with an exclusive next-month bound (`monthAfter`).

### Tested (post-UI verification round)
- Added `autoProvision`/month-statistics coverage in `api/__tests__/subscriptions-router.test.ts` (calendar month counts, converted totals, and payment-netted amount due). Subscription + calendar suites re-run green after the fixes; browser-verified end-to-end against a seeded demo account (cards/table/split/stats views, calendar source toggle, `?section=subscriptions` preset, deep-link pulse, dashboard card, real expense posting from a recorded payment).

### Added
- **Subscription Management module (P1–P4)** — first-class recurring-cost tracking for business accounts, Wallos-inspired but branch-scoped (no household model):
  - **Data layer** (`db/`): `subscription_cycle` / `subscription_status` / `subscription_posting` enums, `subscriptions` + `subscription_payments` tables (nullable `locationId` = whole business, `postingLocationId` for business-wide posting, unique `(subscriptionId, cycleDueDate)` idempotency guard), `subscription_paid` notification clear reason, `subscription_due_digest` email log type. Migration `db/migrations/0031_subscription_management.sql` (idempotent DDL + `role_permissions` merge so DB-backed role matrices gain the new permissions), registered in `api/test/setup.ts` and `db/migrations/meta/_journal.json`.
  - **Money math** (`api/lib/subscription-math.ts`): Wallos-parity `monthlyNormalized` / `yearlyNormalized`, `advanceDueDate` with month-end clamping, `cycleProgress`, real-due-date `projectMonths`, `parsePositiveAmount` — all decimal.js, 60 unit tests.
  - **Accounting posting** (`api/lib/subscription-posting.ts`, `api/lib/subscription-service.ts`): `postingMode` = expense (P&L) / bill (AP, settled via `payBill`) / none, reusing the house `ledgerEntries` + `accounts.currentBalance` mechanics; business-wide subs post to `postingLocationId`. Atomic payment recording with rollback verified.
  - **API** (`api/subscriptions-router.ts`, mounted as `subscriptions`): `list` (filters/scope/sort/pagination + computed fields + base-currency totals), `get`, `create`, `update`, `delete`, `clone`, `pause`/`resume`, `cancel` (with successor tracking), `renew`, `recordPayment`, `confirmPayment`, `payments.list`, `calendar`, `stats`, `autoProvisionBudgets` (draft-plan budget lines for subscription categories). New `subscriptions:view/manage/pay` permissions (owner/admin/manager all; viewer view-only; employee unchanged) with a dedicated write rate limiter.
  - **Scheduler** (`api/lib/subscription-sweep.ts` + `api/boot.ts` daily job): due-soon / due-today re-highlight / overdue escalation (warning → critical at 3 days) notifications with per-user fan-out (branch assignment + `subscriptions:view`), auto-renew advance with `confirmed=false` pending payments (replay-safe), trial-expiry notices; `api/lib/subscription-digest.ts` sends one logged digest email per business per day.
  - **UI**: `/subscriptions` page (`src/pages/Subscriptions.tsx` — summary strip, filters, Cards/Table/Split views, detail + payment + cancellation dialogs, `?highlight=<id>` pulse deep links), `SubscriptionFormDialog` (incl. the "Post to branch" rule), `SegmentedToggle`, `SubscriptionStats` (KPI cards, category/branch donuts, 12-month forecast with `budgetPlans` budget line, upcoming/cancellations), CSV export (subscriptions + payments), dashboard `SubscriptionsCard`, Calendar hub **source toggle** (Subscriptions / Bills / Both) with legend, monthly subscription strip with over-budget warning, and `?section=subscriptions` deep-link preset.
  - **External API (v1)**: `/api/v1/subscriptions` (list), `/subscriptions/payments` (list), `POST /subscriptions/{id}/payments` behind new `subscriptions:read` / `subscriptions:write` scopes, documented in `docs/api-reference/openapi.yaml`; bank-feed matching design note in the spec (`spec.md` §12).

### Fixed
- **Calendar date range frozen at mount** — `futureDate` ignored `daysAhead` changes; now derived via `useMemo` (`src/pages/Calendar.tsx`).
- **`?section=subscriptions` rendered an empty page** — the calendar body was gated on `section === "calendar"` only.

### Tested
- 37 new tests: `api/__tests__/subscriptions-{math,router,sweep,digest,v1}.test.ts` (103 incl. migration test), `src/pages/__tests__/Subscriptions.test.tsx`, `src/pages/__tests__/Calendar-toggle.test.tsx`, `src/components/__tests__/segmented-toggle.test.tsx`. Covers CRUD/validation, cross-business + branch isolation, server-side permission gating, atomic posting with rollback, duplicate-cycle guard, posting location rules, sweep idempotency + fan-out + escalation, digest once-per-day, API-key scopes + 409 conflicts. Full suite: **105 files / 829 tests green** (`npm test`); `npm run check` and `npm run lint` show only pre-existing repo issues in unrelated files (unchanged by this batch); `npm run build` succeeds.

### Added
- **Subscription management spec** — detailed implementation spec for a business-oriented (non-household) subscription module inspired by Wallos: branch-scoped subscription registry with lifecycle (pause/cancel/replace), Wallos-parity cycle math (monthly normalization, progress, 12-month projection), calendar hub type toggle (Subscriptions/Bills/Both), payment history with transactional expense/bill posting, due-soon/overdue notification sweep, and stats (KPIs, category + branch donuts, forecast vs budget). Docs: `.trae/specs/subscription-management/{spec,tasks,checklist}.md`. No application code changed in this batch.

### Fixed
- **Local-auth login bypass for passwordless users** — `localAuth.login` now rejects users with no `passwordHash` instead of skipping verification and logging them in with any password (`api/local-auth-router.ts`).
- **Unauthenticated business PII exposure in `lookupAccount`** — the endpoint now returns only the minimal public fields (`id`, `accountId`, `name`) instead of the full business row (`kraPin`, `email`, `phone`, plan/limits) (`api/local-auth-router.ts`).
- **Noisy auth logging** — removed `console.log` of every `login`/`lookupAccount` attempt, including usernames (`api/local-auth-router.ts`).

## [1.2.0] - 2026-07-27

### Changed
- **Version bump to 1.2.0** — `package.json`, `package-lock.json`, and `src/lib/version.ts`.

## [Unreleased]

### Added
- **Mobile Money Agents solution page** — new public marketing page at `/solutions/mobile-money-agents` (`src/pages/MobileMoneyAgents.tsx`, lazy-loaded route in `src/App.tsx`) aimed at mobile money agents and agent-outlet operators. It markets cash position across outlets, M-PESA/Airtel Money SMS import, e-money movement, the daily wallet ledger, deposits/drawings/transfers, location-tagged outlet expenses, per-outlet accounts, bill alerts and reporting. Every capability claimed on the page is backed by shipped code; the outlet-control features that do **not** exist yet (cash handover, open/close day, expected-vs-counted cash, shortage/surplus review, per-outlet e-float position) are confined to an explicitly labelled "Not available yet — being built" roadmap section, and the page states plainly that Finaflow does not process mobile money transactions.
- **`MobileMoneyAgents` page tests** — `src/pages/__tests__/MobileMoneyAgents.test.tsx` covers the hero CTAs, shipped-capability content and in-page anchors, and adds an honesty guard that fails if any not-yet-shipped term (`handover`, `shortage`, `surplus`, `e-float`, `close day`, `salesbook`) appears *before* the roadmap section — so a future edit cannot quietly sell roadmap items as available. It also asserts no CSV or statement upload is advertised.

### Changed
- **Home page Solutions section** — new `#solutions` section on the landing page (`src/pages/Home.tsx`) with three audience cards: Mobile Money Agents (links to the new dedicated page), Retail & Multi-Branch Shops (`#features`) and Accountants & Consultants (partner signup). A matching "Solutions" entry was added to the desktop and mobile navigation.
- **`src/pages/__tests__/Home.test.tsx`** — added coverage for the Solutions section links, the `#solutions` nav anchor and the non-agent card destinations.

### Fixed
- **False CSV-import claims in marketing copy** — the landing page told visitors they could "upload a CSV" during setup and "import sales, expenses, and account balances via CSV", and the dashboard's Mobile Wallet card referred to importing an "Airtel or M-Pesa statement". Only CSV *export* exists (`src/pages/Expenses.tsx`); wallet transactions are imported by pasting SMS (`wallet.transactions.importSms`). The copy now describes the real import path.

### Added
- **Admin SMTP configuration** — SMTP settings are now persisted to the database (`app_settings` key `smtp_config`, tenant-agnostic) with environment variables as a fallback source. `admin.updateSmtpConfig` no longer depends on a writable `.env`; any `.env` sync failure (e.g. `EACCES` in Docker) is collected as a warning instead of crashing the request. `admin.getSmtpConfig` now reports the effective `source` (`database`/`env`), and the Admin SMTP tab shows the current configuration (username, password state, source badge) with an "Edit" flow that prefills the form and leaves the password untouched when omitted. `from` accepts both `name@example.com` and `"Name <name@example.com>"` formats. `admin.updateSmtpConfig` no longer depends on a writable `.env`; any `.env` sync failure (e.g. `EACCES` in Docker) is collected as a warning instead of crashing the request. `admin.getSmtpConfig` now reports the effective `source` (`database`/`env`), and the Admin SMTP tab shows the current configuration (username, password state, source badge) with an "Edit" flow that prefills the form and leaves the password untouched when omitted. `from` accepts both `name@example.com` and `"Name <name@example.com>"` formats.
- **Admin test-email error detail** — `admin.sendTestEmail` returns the underlying delivery error (and `logId`) instead of a generic "Test email failed"; the email logs table surfaces `errorMessage` on failed rows.
- **Admin account drill-down** — `admin.getAccountDetail` returns an account's businesses (with per-business user counts) and users (username, email, role, status, last sign-in, business memberships), so support can see the email and username on file for each account. The Admin Accounts tab renders this in a detail dialog with a "NO EMAIL" badge for users missing an address.
- **Admin-initiated password reset** — `admin.sendPasswordReset` creates a single-use 60-minute reset token for a user (sharing the existing local-auth token flow) and emails the reset link; if SMTP is not configured or delivery fails, the admin gets the copyable reset URL to share manually. Users without an email address are rejected with a clear error.
- **Shared password-reset helpers** — new `api/lib/password-reset.ts` (`createPasswordResetForUser`, `sendPasswordResetEmail`) reused by the public forgot-password flow and the admin flow.
- **`isEmailConfiguredAsync`** — DB-aware email configuration check used by registration, password change, and reset flows (previously env-only).

### Changed
- **`api/lib/email.ts`** — email configuration resolution is now asynchronous and DB-aware (`getSmtpConfig` + `getSmtpPassword`), with `resetEmailTransporter()` to pick up config changes; the legacy sync `isEmailConfigured` API is preserved.
- **`api/lib/update-env.ts`** — added `updateEnvVarSafe`, a best-effort `.env` writer that never throws (`{ ok, warning }`); `updateEnvVar` keeps its throwing behavior for backward compatibility.
- **`api/lib/logged-email.ts`** — delivery results now include `error: string | null`.

### Fixed
- **Admin SMTP save crash on read-only filesystems** — configuring SMTP in the admin UI previously threw `EACCES: permission denied, open '/app/.env'` in containerized deployments; configuration now persists to the database and succeeds with warnings.
- **Test email failures were opaque** — the admin UI now shows the real delivery error instead of a generic failure message.


- **`integrationFinabill.listPaymentAccounts`** — new tRPC query (scope: `accounts:read`) exposing money accounts (cash drawers, M-PESA tills, wallets, bank accounts — `accountType IS NULL`) with `type`, `currentBalance`, `currency`, and location name, so FinaBill can mirror real payment accounts and live balances instead of deriving them from the Chart of Accounts.
- **`integrationFinabill.listAccountTransactions`** — new tRPC query (scope: `accounts:read`) returning ledger entries for one money account, oldest-first and cursor-paginated by entry id (`sinceEntryId`/`limit`), rejecting CoA/other-business accounts, so FinaBill can pull real transaction history and derive true opening balances.
- **`integrationFinabill.upsertAccount`** — new tRPC mutation (scope: `accounts:write`) that creates/updates a Chart of Accounts entry pushed from FinaBill, matched by `externalId` → `accountType`+`code` → `accountType`+`name`, stamping `finabillAccountId`.
- **Bills & expenses sync endpoints** — `integrationFinabill.listBills` (scope: `bills:read`), `integrationFinabill.upsertBill` (scope: `bills:write`, resolves/creates the supplier and replaces line items), and `integrationFinabill.listExpenses` (scope: `expenses:read`) for bidirectional bill/expense sync with FinaBill.
- **Connect scopes** — `accounts:write`, `bills:read`, `bills:write`, and `expenses:read` added to `DEFAULT_CONNECT_SCOPES` (and the legacy `read`/`write` aliases) so newly-paired FinaBill connections can sync accounts, bills, and expenses.
- **Suppliers & bills external linkage** — `suppliers.externalId` and `bills.externalId`/`externalSystem` columns (with a partial unique index on suppliers) let FinaBill-originated records round-trip without duplication (migration `0030_finabill_sync_expansion`).
- **Extended webhook payloads** — `bill.paid` and `expense.created` outgoing webhooks now carry the full detail (supplier, line items, external linkage) FinaBill needs to materialize the matching expense/bill.

### Changed
- **`mpesa` merged into `wallet`** — M-PESA money accounts are represented via the `wallet` account type; the standalone `mpesa` type is no longer distinct in the account-type enum.

### Fixed
- **`upsertBill` wiped the supplier link on update** — an update that omitted supplier info previously set `supplierId` to null, orphaning the existing linkage. The supplier link is now only touched when the push carries supplier info.

## [1.1.2] - 2026-07-21

### Added
- **Expense category write API** — `POST /api/v1/categories` upserts expense categories (scope: `categories:write`). Matches by FinaBill `externalId` then by name; stores partner id on `externalAccountCode` / `externalSystem=finabill`. Income category type is rejected with a clear validation error until FF models income categories (map income via CoA revenue accounts).
- **tRPC parity** — `integrationFinabill.upsertCategory` thin wrapper over the same service method.
- **OpenAPI / Scalar** — POST `/categories`, `UpsertCategoryInput` / `UpsertCategoryResult`, and `categories:write` scope documented in `docs/api-reference/openapi.yaml` and `docs/authentication.md`.
- **Connect scopes** — `categories:write` included in `DEFAULT_CONNECT_SCOPES` and legacy `write` alias.

### Changed
- **Version bump to 1.1.2** — `package.json` and `src/lib/version.ts`.

### Fixed
- **CI integration test isolation** — Vitest 4 no longer honors `singleFork`, so API suites were running files in parallel against one Postgres DB. Test bootstrap also truncated `locations` and dropped budget plan tables on every setup pass, which raced with seeded data and produced `budget_plan_buckets does not exist`, `Location not found for business or inactive`, and missing location counters after business reset. Forced `fileParallelism: false` + `maxWorkers: 1`, made bootstrap once-only and non-destructive, and verified migration 0014 tables exist after apply (`vitest.config.ts`, `api/test/setup.ts`, `api/__tests__/budgets-router.test.ts`).

### Added
- **Unified REST API v1** (`/api/v1/`) — all external integration endpoints are now available as standard REST routes with a consistent `{ data, meta }` / `{ error, meta }` response envelope. No more tRPC wire format required for external consumers.
  - `GET /api/v1/verify` — verify API key
  - `GET /api/v1/accounts` — list accounts (scope: `accounts:read`)
  - `GET /api/v1/suppliers` — list suppliers (scope: `suppliers:read`)
  - `POST /api/v1/suppliers` — upsert supplier (scope: `suppliers:write`)
  - `GET /api/v1/categories` — list expense categories (scope: `categories:read`)
  - `POST /api/v1/categories` — upsert expense category (scope: `categories:write`)
  - `GET /api/v1/business/profile` — get business profile (scope: `business:read`)
  - `GET /api/v1/locations` — list locations (scope: `locations:read`)
  - `GET /api/v1/users` — list users (scope: `users:read`)
  - `POST /api/v1/users` — upsert user (scope: `users:write`)
  - `GET /api/v1/roles` — list role templates (scope: `users:read`)
  - `POST /api/v1/daily-sales` — ingest daily sales (scope: `sales:write`)
  - `POST /api/v1/webhooks/finabill` — incoming FinaBill webhook with HMAC verification
  - `POST /api/v1/wallet-webhooks/:provider` — incoming mobile wallet webhook (mpesa, airtel_money, sasapay)
- **API documentation at `/docs`** — Scalar-powered interactive API reference served from the Hono app, reading from `docs/api-reference/openapi.yaml`.
- **OpenAPI 3.1 spec** (`docs/api-reference/openapi.yaml`) — covers all 12 v1 endpoints, 6 outgoing webhook events, authentication, scopes, pagination, and error contracts.
- **Documentation pages** — `docs/authentication.md` (API keys, scopes, rate limits, error codes) and `docs/webhooks.md` (incoming/outgoing webhook contract, signature verification, retry policy, event catalog).
- **Request ID tracing** — every v1 response includes `X-Request-Id` header and `meta.requestId` in the JSON body.
- **Centralized scope registry** (`api/lib/api-scopes.ts`) — granular `resource:action` scopes with legacy alias resolution so existing `read`/`write` keys keep working.
- **Shared zod schemas** (`api/schemas/index.ts`) — single source of truth for request validation, webhook payload schemas, and pagination. Includes all 6 outgoing webhook event payload schemas.
- **Pagination on all v1 list endpoints** — `?offset=0&limit=20` query params with `{ page, limit, total, totalPages }` in response meta.
- **Service layer** (`api/lib/integration-service.ts`) — shared business logic extracted from the tRPC router, used by both REST and tRPC paths.
- **Rate limiting on connect endpoints** — `/api/connect/*` endpoints now have a 30 req/min limiter to prevent brute-force pairing attacks.
- **Rate limiting on integration endpoints** — all `/api/v1/` routes have a 100 req/min limiter.
- **tRPC `.meta()` descriptions** on all `integrationFinabill` router procedures for future doc generation.

### Changed
- **Granular API scopes** — scopes now follow `resource:action` naming: `accounts:read`, `suppliers:read`, `suppliers:write`, `categories:read`, `categories:write`, `business:read`, `locations:read`, `users:read`, `users:write`, `sales:write`, `journal:write`, `webhooks`. Legacy `read`/`write` scopes still work via alias resolution.
- **`DEFAULT_CONNECT_SCOPES` tightened** — removed `admin` (overly broad), `coa:read` and `supplier:read` (redundant). Now uses the shared registry from `api-scopes.ts`.
- **`integrationFinabillRouter` refactored** — tRPC router is now a thin wrapper over `integration-service.ts`. All business logic lives in the service layer.
- **`boot.ts` cleaned up** — inline webhook handler, `constantTimeCompare`, and daily-sales handler removed. All moved to proper modules.
- **`/debug-sentry` gated** — only available when `NODE_ENV !== "production"`.
- **`constantTimeCompare` moved** to `api/lib/crypto.ts` alongside other crypto utilities.
- **Old paths deprecated** — `/api/integration/daily-sales` and `/api/webhooks/finabill` now return `307` redirects to their v1 equivalents with `Deprecation: true` header.
- **AGENTS.md Integrations section** updated to reflect the new v1 API surface, scope model, and architecture.
- **Removed unused `Sentry` import** from `api/middleware.ts`.

### Fixed
- **Webhook catch-all parses body** — `/api/webhooks/:provider` now actually reads the request body instead of passing an empty `{}`.
- **CSRF exemption for v1** — `/api/v1` routes are properly exempted from CSRF (machine-to-machine via API key).
- **AGENTS.md rate limits corrected** — updated from stale 100/min to actual 500/min, with integration (100/min) and connect (30/min) limits documented.

## [1.1.1] - 2026-07-11

### Changed
- **Version bump to 1.1.1** - Updated application version across package.json, package-lock.json, version.ts, and CHANGELOG.md in preparation for deployment.

## [Unreleased] - Dashboard Coherence: Featured Cash Position, 30-Day Cashflow Trend, and Mobile Wallet Mirror

Made the main `/dashboard` page read top-down (position → trend → KPIs → details → alerts → summaries), added three new cards, and fixed the long-standing data-visibility gap where `summary.wallet` was returned by the backend but never rendered.

### Added
- **Featured Cash Position card** - new full-width hero card showing total cash on hand across all branches with a horizontal stacked bar breaking the total down by account type (Cash / Bank / Wallet / Other). Uses the `#2E7D32` gradient aesthetic from `Home.tsx` (`src/features/dashboard/CashPositionCard.tsx`, `src/features/dashboard/cash-position.ts`).
- **30-Day Cashflow Trend chart** - new Recharts ComposedChart showing daily sales (area), expenses (bars), and net (line) over the selected period, with an empty-state fallback and a KES-denominated y-axis (`src/features/dashboard/CashflowTrendCard.tsx`, `src/features/dashboard/cashflow-trend-data.ts`).
- **Mobile Wallet Summary card** - mirrors the existing M-PESA Summary block and reads from the previously-orphaned `summary.wallet` field. Falls back to a one-line empty state when no wallet activity exists (`src/features/dashboard/MobileWalletSummaryCard.tsx`).
- **`dashboard.cashflowTrend` query** - new tRPC query that returns a dense per-day series of `{ date, sales, expenses, net }` for the requested date range, respecting the same `getCurrentBusinessLocationIds` filter as `summary` (`api/dashboard-router.ts`).
- **`summary.previousPeriodTotals`** - the same-window total sales and total expenses for the period of equal length immediately preceding the current range, used to compute the trend % on each KPI card (`api/dashboard-router.ts`).
- **`summary.cashPosition`** - aggregated cash position broken down by account type, returned alongside the existing `accounts` array (`api/dashboard-router.ts`).
- **TrendKpiCard** - replacement for the in-page `KpiCard` helper. Adds a trend % badge in the corner (▲ green / ▼ red / — grey) computed from `previousPeriodTotals`, plus a gradient background that matches the Home page aesthetic (`src/features/dashboard/TrendKpiCard.tsx`).
- **BillsPipelineCard** - unified card with three timeline sections (Overdue, Due in 7 Days, Due in 8–30 Days) that replaces the two separate alert cards and surfaces the previously-orphaned `alerts.upcomingBills30` data (`src/features/dashboard/BillsPipelineCard.tsx`).
- **TodayStrip** - compact two-up row showing "Yesterday's Income" (from `dashboard.previousDayIncome`) and "Pending Today" (count + amount from `dashboard.dailyPayments`) to anchor the user in the right-now before they read the period view (`src/features/dashboard/TodayStrip.tsx`).

### Changed
- **Dashboard layout reshuffled** - new top-down order: header → Cash Position → 4 KPI cards (with trend %) → Today Strip + 30-day trend chart → Account Balances + Quick Actions → Bills Pipeline → M-PESA + Mobile Wallet pair (`src/pages/Dashboard.tsx`).
- **KPI count reduced from 5 to 4** - "Unpaid Sales" was removed because it duplicates the Bills Pipeline. The remaining KPIs (Total Sales, Total Expenses, Net Cashflow, Bills Due) now fit cleanly on a 4-column grid at `lg:` and stack properly on mobile.
- **M-PESA Summary retained inline** - the M-PESA block stays where it is; only a sibling Mobile Wallet card was added so the layout is now symmetric. The original M-PESA markup was untouched to avoid scope creep.
- **Permission gating on new cards** - `CashPositionCard` and the KPI row gate on `ACCOUNTS_VIEW`; `MobileWalletSummaryCard` gates on `WALLET_VIEW`; `BillsPipelineCard` gates on `BILLS_VIEW`. `TodayStrip` and `CashflowTrendCard` always render.

### Tests
- Added unit coverage for the cash position aggregator and the cashflow trend chart helpers (`src/features/dashboard/__tests__/cash-position.test.ts`, `src/features/dashboard/__tests__/cashflow-trend-data.test.ts`).
- Added source-level regression test asserting the new feature sub-components are wired into the Dashboard page and the in-page `KpiCard` helper is gone (`src/pages/__tests__/dashboard-coherence.test.ts`).
- Added backend source-level regression test for the new `cashflowTrend` query, the `previousPeriodTotals` extension, and the `cashPosition` extension (`api/__tests__/dashboard-summary-extensions.test.ts`).

## [Unreleased] - Partner Leads Engine, Settings Referral Attribution, and Allocation Visibility

Implemented the partner leads engine foundation, added account-level post-signup referral attribution in Settings, added the new Partner Dashboard leads workspace, and corrected allocation visibility so business owners still keep their owner-side allocation management in Businesses while partner-only claim access stays restricted.

### Added
- **Leads engine backend** - added the `leads` table, migration `0029_partner_leads`, lead normalization/matching helpers, invitation templates, and the new `leads` API router for create/list/update/email/SMS invite flows (`db/schema.ts`, `db/migrations/0029_partner_leads.sql`, `api/lib/leads.ts`, `api/leads-router.ts`, `api/router.ts`, `api/lib/email-templates.ts`).
- **Signup and Settings referral attribution** - signup now marks matching leads as converted, and Settings can now save an account-level `Referred By` code with commission-eligibility feedback (`api/local-auth-router.ts`, `api/account-subscriptions-router.ts`, `src/pages/Settings.tsx`).
- **Partner Dashboard leads workspace** - added the `Leads` tab, lead metrics, lead management UI, and owner allocation management in the dashboard (`src/pages/PartnerDashboard.tsx`, `src/components/partner/LeadsTab.tsx`, `src/components/partner/LeadFormDialog.tsx`, `src/components/partner/LeadStatusBadge.tsx`).

### Changed
- **Allocation visibility corrected** - restored owner-side `Partner Allocations` management in `Businesses` for business managers/owners, while keeping the claim-side allocation surface gated in `AllocationsTab` for partner/admin users (`src/pages/Businesses.tsx`, `src/components/partner/AllocationsTab.tsx`, `api/partner-router.ts`).

### Tests
- Added backend coverage for leads router flows, account-level referral attribution, and allocation authorization (`api/__tests__/leads-router.test.ts`, `api/__tests__/account-subscription-referral.test.ts`, `api/__tests__/partner-allocation-authorization.test.ts`, `api/lib/__tests__/leads.test.ts`, `api/__tests__/local-auth-registration.test.ts`).
- Added frontend regression coverage for Settings referral UI, Businesses allocation visibility, and Partner Dashboard tab wiring (`src/pages/__tests__/partner-dashboard-visibility.test.ts`).
- Verified the corrected owner allocation behavior with `npx vitest run api/__tests__/partner-allocation-authorization.test.ts src/pages/__tests__/partner-dashboard-visibility.test.ts`.

## [Unreleased] — Fina Connect target-business visibility

Show which sibling business each connected business is paired with, so users can tell at a glance which FinaBill/FinaFlow business they are linked to.

### Added
- **`targetBusinessId` and `targetBusinessName` columns** on `integration_connections` to store the paired business identity from the sibling app (`db/schema.ts`, `db/migrations/0027_fina_connect_target_business.sql`).
- **Backend target-business plumbing** — `connect-service` stores the partner business ID and name during connect, passes them through the `partner-approve` and `complete` machine-to-machine calls, and returns them from `listBusinessConnectionStates` (`api/lib/integrations/connect-service.ts`, `api/boot.ts`).
- **Multi-business connection status panel** on the FinaBill card now shows the connected sibling business name and a “Switch” action per business (`src/components/FinabillIntegrationCard.tsx`).

### Changed
- The connected-state message now includes the sibling business name: e.g. “This business is connected to FinaBill (Acme Invoicing)”.
- Pairing codes remain copyable with a clear “Continue to partner” button; duplicate-business guards are still enforced.

### Tests
- Targeted ESLint on the changed FinaFlow and FinaBill files returns no new errors.
- FinaFlow `npm run typecheck` passes.
- FinaBill `npm run typecheck` still reports pre-existing, unrelated errors in `pdf.test.ts`, `payments/collection-service.ts`, `events.ts`, and `PaymentFiscalSettings.tsx`.

## [Unreleased] — Payment Method Assignment Refresh & Location Permission Sync

Fixed the payment-method-to-branch assignment UI not refreshing after a successful add, and removed the stale-location-assignment block in daily sales entry by keeping the auth profile cache current.

### Fixed
- **Payment method branch assignment now refreshes immediately** — `assignToLocation` success in `src/pages/Accounts.tsx` now awaits targeted invalidation of `paymentMethods.byLocation` and explicitly refetches the location-specific assignment list, so the newly added method appears right after the toast.
- **Daily sales no longer blocks on stale assigned locations** — `useAuth` in `src/hooks/useAuth.ts` sets `staleTime: 0` on `localAuth.me`, ensuring `assignedLocationIds` is re-fetched whenever the hook is observed. `src/pages/Users.tsx` also invalidates `localAuth.me` after `setUserLocations` and `users.update` change location assignments, so the LocationSelector enforces the most current set.

### Tests
- Added frontend-regression assertions in `api/__tests__/frontend-regressions.test.ts` guarding the refetch pattern, the auth stale-time setting, and the `localAuth.me` invalidation after location updates.
- `api/__tests__/user-location-enforcement.test.ts`, `e2e/__tests__/user-multi-location-flow.test.ts`, `api/__tests__/journal-and-sales.test.ts`, `e2e/__tests__/sales-cycle.test.ts`, and `api/__tests__/users-create-values.test.ts` remain green.
- `npm run check` passes.

## [Unreleased] — Inline Supplier & Category Creation in Bills and Expenses

Replaced the side-by-side "New" buttons next to supplier and category fields with a compact "+ Add …" option at the bottom of each combobox, freeing horizontal space and removing mobile scroll.

### Changed
- **Bills page inline creation** — supplier and category selects now show `+ Add supplier` / `+ Add category` as the last option in the dropdown. Selecting them opens the existing quick-create dialogs without leaving the form (`src/pages/Bills.tsx`).
- **Expenses page inline creation** — same inline add-new behavior for suppliers and categories (`src/pages/Expenses.tsx`).
- **Quick-create dialogs are now fully controlled** — `QuickCategoryDialog` and `QuickSupplierDialog` accept optional `open` / `onOpenChange` and an optional `trigger`; when no trigger is provided they render only the dialog content and are opened via the parent (`src/components/QuickCategoryDialog.tsx`, `src/components/QuickSupplierDialog.tsx`).
- **ExpenseCategorySelector supports add-new option** — added optional `onAddNew` / `addNewLabel` props that render a final `+ Add category` option and intercept it without changing the controlled value (`src/components/ExpenseCategorySelector.tsx`).

### Tests
- `npm run check` passes.

## [Unreleased] — Database Performance & Integrity

Added production-safe indexes and foreign keys to high-volume financial tables, plus tooling to keep future schema changes safe.

### Added
- **Core performance indexes** — 40 new partial/composite indexes on `bills`, `expenses`, `daily_sales`, `ledger_entries`, `bill_payments`, `recurring_bill_templates`, `debts`, `mpesa_transactions`, `api_keys`, `locations`, `businesses`, `users`, `accounts`, `audit_log`, and `exchange_rates` (`db/schema.ts`, `db/migrations/0017_steep_tarantula.sql`).
- **Core foreign keys** — 25 `NO ACTION` FKs on financial tables (e.g. `bills.supplierId`, `expenses.billId`, `bill_payments.billId`) added with `NOT VALID` + `VALIDATE CONSTRAINT` to avoid long locks (`db/schema.ts`, `db/migrations/0018_bent_hellcat.sql`).
- **Migration safety check script** — read-only diagnostic that reports table row counts, missing indexes, and orphan rows for proposed FKs (`scripts/migration-safety-check.ts`).
- **Database migration runbook** — documents backup, `CONCURRENTLY`, `NOT VALID`/`VALIDATE`, rollback, and validation steps (`docs/database-migrations.md`).

### Changed
- **Schema indexes/FKs** — `db/schema.ts` now declares the new indexes and foreign keys as the source of truth.

### Tests
- Ran `scripts/migration-safety-check.ts` against the dev database: zero orphan rows found.
- Applied `0017` and `0018` manually to the dev database; all `CREATE INDEX CONCURRENTLY` builds and FK validations succeeded.
- `npm run check` passes.

## [Unreleased] — Production Risk Hardening for Integrations

Hardened uncommitted integration/migration work before commit: fixed migration collisions, tenant isolation, machine-auth scopes, and ledger soft-delete filters.

### Added
- **Additive migration `0025_integration_connections_and_channel_maps`** — creates `integration_connections` and `external_channel_mappings`, adds `api_keys.expiresAt` and `daily_sales.source_batch_id`, and installs FK/index guards with `IF NOT EXISTS` (`db/migrations/0025_integration_connections_and_channel_maps.sql`).
- **Scoped machine auth** — Hono API-key middleware accepts a required scope (`sales:write`, etc.); daily-sales ingest requires `sales:write` (`api/lib/api-key-middleware.ts`, `api/boot.ts`).
- **Integration user role allowlist** — Finabill `upsertUser` requires `users:write` and only allows non-privileged roles (`manager`, `employee`, `accountant`, `viewer`, `cashier`) with location ownership checks (`api/integration-finabill-router.ts`).

### Changed
- **Daily sales ingest requires `locationId` + `sourceBatchId`** — no longer picks the first active location for a business (`api/lib/daily-sales-ingestion.ts`, `api/boot.ts`).
- **CSRF allowlist** — machine routes under `/api/integration/` are exempt alongside webhooks/tRPC (`api/lib/csrf.ts`).
- **Journal create tenant binding** — API-key callers are forced to their key's `businessId` (`api/journal-router.ts`).
- **Webhook master-data updates** — `coa.updated` / `supplier.updated` require `externalId` (no name-only matching) (`api/lib/webhook-handlers.ts`).

### Fixed
- **Removed colliding migrations** — deleted unsafe `0016_fresh_impossible_man`, `0018_silent_lorna_dane`, `0024_api_keys_expires_at`, and phantom journal tags that could break production migrators.
- **Ledger soft-delete filters** — bill/expense deletes now filter by `transactionType` (`expense` / `bill_payment`) so unrelated ledger rows with the same `transactionId` are not soft-deleted (`api/bills-router.ts`, `api/expenses-router.ts`).

### Tests
- Updated Finabill integration tests for required `locationId` and scoped middleware (`api/__tests__/integration-finabill.test.ts`).
- `npm run check` and targeted integration/delete-guard tests.

## [Unreleased] — Partner & Referral Improvements

Fixed the broken referral-code landing flow, made partner pages usable on mobile, and ensured referred businesses show up in the partner client list.

### Added
- **Referral code prefill** — visiting `/login?ref=FINA…` now opens the Sign Up tab and prefills the referral code field automatically (`src/pages/Login.tsx`).

### Changed
- **Partner Dashboard mobile layout** — the referral link, referred-business list, client list, and commission history now render as stacked cards on small screens while keeping desktop tables. The "Calculate Commissions" button remains above "Generate Code" and both are full-width on mobile (`src/pages/PartnerDashboard.tsx`).
- **Allocation management mobile layout** — business/right selectors, generated code/link display, and the allocations list now stack cleanly on mobile (`src/components/partner/AllocationManagement.tsx`).
- **Allocations tab mobile layout** — the claim code input/button stack vertically on mobile and allocated businesses render as cards (`src/components/partner/AllocationsTab.tsx`).

### Fixed
- **Partner client list now includes referred businesses** — `partnerRouter.clients` now returns businesses where the user is either the assigned partner or the referring user (`api/partner-router.ts`).

### Tests
- `npm run check` passes.
- `api/__tests__/partner-allocations-contract.test.ts`, `api/__tests__/partner-allocations-rights.test.ts`, and `api/__tests__/local-auth-registration.test.ts` remain green.

## [Unreleased] — Partner Dashboard Mobile Layout

Fixed the Partner Dashboard header on mobile so the action buttons no longer overflow the screen.

### Changed
- **Partner header actions** — the "Calculate Commissions" and "Generate Code" buttons now stack vertically on mobile, with "Calculate Commissions" on top as requested. On desktop they remain side-by-side. Both buttons are full-width on small screens (`src/pages/PartnerDashboard.tsx`).

## [Unreleased] — Journal Entries Mobile Usability

Made the Journal Entries page usable on mobile devices by fixing the Chart-of-Accounts account picker and reworking the line-item layout so it no longer relies on a cramped 12-column grid.

### Changed
- **Journal line-item layout** — each line is now a self-contained card on mobile with the account picker, debit/credit/memo fields stacked clearly. On larger screens the same card collapses into a compact horizontal row (`src/pages/JournalEntries.tsx`).
- **Journal entry details dialog** — replaced the rigid three-column table with a stacked list of lines that fits narrow screens (`src/pages/JournalEntries.tsx`).
- **CoA account picker popover** — the picker now opens wide enough for mobile (`w-[calc(100vw-2rem)] max-w-sm`) and stays anchored below the trigger, with a larger touch-friendly search input and scrollable grouped account list (`src/components/CoAJournalAccountPicker.tsx`).

### Tests
- `npm run check` passes and `api/__tests__/journal-and-sales.test.ts` remains green.

## [Unreleased] — Expense Category UX, Inline Supplier/Category Creation, Delete-After-Revert Fixes

Improved expense-category management on mobile, added permission-gated inline supplier/category creation during expense and bill entry, and fixed the inability to delete bills and expenses after they had been reversed.

### Added
- **Inline supplier creation** — a "New Supplier" button next to the supplier select in the Add Expense, Add Bill, and Add Recurring Bill forms lets users with `SUPPLIERS_MANAGE` create a supplier on the fly and immediately select it (`src/components/QuickSupplierDialog.tsx`, `src/pages/Expenses.tsx`, `src/pages/Bills.tsx`).
- **Inline expense-category creation** — a "New Category" button next to the category selector in the same forms lets users with `EXPENSE_CATEGORIES_MANAGE` add a category without leaving the form (`src/components/QuickCategoryDialog.tsx`, `src/pages/Expenses.tsx`, `src/pages/Bills.tsx`).

### Changed
- **Expense category editor UI** — the Categories tab now displays categories as responsive cards with always-visible edit/delete actions, color dots, classification badges, and account-mode labels. Editing opens a full dialog with name, description, color, classification, accounting mode, and default account instead of tiny inline hover controls (`src/pages/Expenses.tsx`).
- **Expense-category permissions** — category create/update/delete mutations now consistently require `EXPENSE_CATEGORIES_MANAGE` on the backend, and the manager role includes that permission so managers can keep managing categories (`api/expenses-router.ts`, `api/middleware.ts`, `src/lib/permissions.ts`).

### Fixed
- **Delete after reverse for expenses** — reversing an expense creates reversal ledger entries, which previously blocked deletion. The delete guard now allows deletion when the record is already reversed and soft-deletes the associated ledger entries and expense items (`api/expenses-router.ts`).
- **Delete after reverse for bills** — the same fix applies to bills: reversed bills can now be deleted, and their ledger entries and bill items are soft-deleted (`api/bills-router.ts`).

### Tests
- Added `posted-delete-guards` test cases verifying that reversed expenses and bills can be deleted and that their ledger entries (and bill items) are soft-deleted (`api/__tests__/posted-delete-guards.test.ts`).
- Marked the `posted record delete guards` suite as sequential to avoid concurrency-related database interference.

## [Unreleased] — Logout & Payment Method Branch Linking

Fixed logout not clearing the session cookie, and tightened the "Tag to Branches" payment-method/account linking UI so only valid branch-level or business-level accounts can be selected.

### Fixed
- **Logout redirect / session clearing** — `useAuth().logout` now calls the `localAuth.logout` tRPC mutation so the server clears the `finaflow_token`, `csrf_token`, and session cookies before resetting client state and redirecting to `/login` (`src/hooks/useAuth.ts`, `src/components/AuthLayout.tsx`). The logout mutations now mirror the original cookie `SameSite`/`Secure` attributes and always clear cookies even if the database session/refresh-token cleanup fails (`api/local-auth-router.ts`).
- **Payment method account linking inconsistency** — the "Tag to Branches" dialog now only shows accounts that belong to the selected branch or are business-level (`locationId` is `null`). This prevents the backend validation error that occurred when users picked an account from a different branch (`src/pages/Accounts.tsx`).

### Changed
- **Branch dropdown in Tag to Branches** — owners and admins now see every branch; other users still see only their assigned branches when location enforcement is enabled (`src/pages/Accounts.tsx`).

## [Unreleased] — tRPC Route Fix & Default Port 3200

Fixed a dev-server routing issue that caused tRPC batch requests to fall through to the 404 handler, and changed the default development port to 3200.

### Fixed
- **tRPC batch route matching** — changed the Hono route patterns in `api/boot.ts` from `/api/trpc*` to `/api/trpc/*` so tRPC batch requests (`/api/trpc/localAuth.lookupAccount?batch=1`) are handled correctly instead of returning a plain `{"error":"Not Found"}` response that the tRPC client could not transform (`api/boot.ts`).

### Changed
- **Default dev server port** — Vite, the standalone backend, and the `APP_URL` fallback now default to port `3200` instead of `3000`/`5173`. The `.env.example` and README have been updated to match (`vite.config.ts`, `api/boot.ts`, `api/lib/env.ts`, `.env.example`, `README.md`).

## [1.0.6]

Release 1.0.6 bundles the admin dashboard, password reset, email logging, owner broadcasts, and notification improvements delivered since 1.0.5.

### Added
- **Admin dashboard** (`/admin`) — super-admin analytics for user sessions, active accounts, new-user retention, plans/trials, and SMTP configuration. Access is gated by `SUPER_ADMIN_ACCOUNT`.
- **Login/logout session logging** — every login and logout is recorded with IP, user agent, account, business, and session duration.
- **Password reset flow** — public `/forgot-password` and `/reset-password` pages with unique email tokens.
- **Email activity logging** — privacy-safe logs of all transactional emails by type and status, visible in the admin Email Logs tab.
- **Owner broadcasts** — super admins can send messages to all system owners via email, in-app notification, or floating popup banner.
- **Floating banner notifications** — active banner notifications render as a dismissible banner at the top of every page and support hyperlinks with read/click/dismiss analytics.
- **Broadcast analytics** — per-broadcast read counts, link clicks, dismissals, read rate, and CTR in the admin Broadcast tab.
- **Account businesses/users columns** — the admin All Accounts table shows business and user counts per account.

## [Unreleased] — Notification Priority, Floating Banners & Link Tracking

Improved the notification system so owner broadcasts are not buried under bill notifications, overdue bills are fetched automatically, popup banners render as floating banners, and banner links support read/click/dismiss analytics.

### Added
- **Account businesses and users in admin** — the "All Accounts" table on the admin dashboard now shows the number of businesses and users per account (`api/admin-router.ts`, `src/pages/Admin.tsx`).
- **Notification priority and link fields** — `notifications` table now has `priority`, `linkUrl`, `linkLabel`, `linkClicks`, `readAt`, and `dismissedAt` columns with supporting indexes (`db/schema.ts`, `db/migrations/0023_notification_priority_and_links.sql`).
- **Auto-generated overdue bill notifications** — `notifications.list` now automatically generates overdue-bill notifications on every fetch, so users no longer need to click "Check Bills" to see them. The explicit "Check Bills" button still works as a manual refresh (`api/notifications-router.ts`).
- **Notification priority sorting** — active notification lists are ordered by `priority DESC` then `createdAt DESC`, so owner broadcasts appear above bill notifications (`api/notifications-router.ts`, `src/components/Layout.tsx`).
- **Floating banner component** — new `<BannerNotifications>` component renders active banner notifications as a dismissible banner at the top of every page inside `Layout`. It tracks reads (2-second view), link clicks, and dismissals (`src/components/BannerNotifications.tsx`, `src/components/Layout.tsx`).
- **Banner link tracking** — `notifications.trackRead`, `notifications.trackLinkClick`, and `notifications.dismissBanner` endpoints record engagement. Banner links open in a new tab and increment click counts (`api/notifications-router.ts`).
- **Owner broadcast priority and links** — broadcasts are created with `priority: 100` and can include an optional link URL/label. The admin Broadcast tab now exposes link fields and a performance analytics table (`api/admin-router.ts`, `src/pages/Admin.tsx`).
- **Broadcast analytics** — new `admin.getNotificationAnalytics` endpoint and dashboard cards/table showing total reads, link clicks, dismissals, read rate, and CTR per broadcast (`api/admin-router.ts`, `src/pages/Admin.tsx`).

### Changed
- **Notification panel** — owner broadcasts now show a red "BROADCAST" badge and a distinct background so they stand out from bill notifications (`src/components/Layout.tsx`).

## [Unreleased] — Password Reset, Email Logs & Owner Broadcasts

Added a self-service password reset flow, privacy-safe email activity logging in the admin dashboard, and super-admin owner broadcast notifications across email, in-app, and banner channels.

### Added
- **Password reset flow** — new public `/forgot-password` and `/reset-password` pages. `localAuth.requestPasswordReset` generates a SHA-256 hashed token stored in `password_reset_tokens` for 1 hour and sends a branded reset email when SMTP is configured; `localAuth.resetPassword` verifies the token, updates the user's password, marks the token used, and revokes active refresh tokens (`src/pages/ForgotPassword.tsx`, `src/pages/ResetPassword.tsx`, `api/local-auth-router.ts`).
- **Password reset email templates** — `passwordResetHtml` and `passwordResetText` branded Finaflow emails that explain the 1-hour expiry and include the reset URL (`api/lib/email-templates.ts`).
- **Email activity logging** — new `email_logs` table records every transactional email by type and status without storing recipient PII. All system emails (welcome, signup notification, password reset, SMTP test, owner broadcast) are logged through `sendLoggedEmail` (`api/lib/logged-email.ts`, `api/lib/email.ts`, `db/schema.ts`, `db/migrations/0021_email_logs.sql`).
- **Admin email logs** — new `admin.getEmailStats` and `admin.getEmailLogs` endpoints plus an "Email Logs" tab in the admin dashboard showing totals, sent today/this week, failures, type breakdown, and a privacy-safe activity table (`api/admin-router.ts`, `src/pages/Admin.tsx`).
- **Owner broadcast notifications** — super admins can compose a title/message and send it to all system owners via email, in-app notification, popup banner, or any combination. Broadcasts are stored in `owner_broadcasts` and surfaced in a new "Broadcast" admin tab (`api/admin-router.ts`, `src/pages/Admin.tsx`, `db/schema.ts`, `db/migrations/0022_owner_broadcasts.sql`).
- **Owner broadcast email templates** — `ownerBroadcastHtml` and `ownerBroadcastText` simple admin-to-owners announcement templates (`api/lib/email-templates.ts`).
- **Database tables** — `password_reset_tokens`, `email_logs`, and `owner_broadcasts` with indexes and cascade rules (`db/schema.ts`, `db/migrations/0020_password_reset_tokens.sql`, `db/migrations/0021_email_logs.sql`, `db/migrations/0022_owner_broadcasts.sql`).

### Changed
- **Login page** — added a "Forgot password?" link on the credentials form that navigates to `/forgot-password` (`src/pages/Login.tsx`).
- **Welcome and signup notification emails** now route through `sendLoggedEmail` so they appear in admin email logs (`api/local-auth-router.ts`).
- **Admin SMTP test** now logs through `sendLoggedEmail` (`api/admin-router.ts`).

## [Unreleased] — Login/Logout Logging & Admin Dashboard

Added platform-wide user session logging and a new super-admin dashboard with analytics, subscription insights, and SMTP configuration.

### Added
- **User session logging** — new `user_sessions` table records every login/logout with IP, user agent, active business, account, and session duration. Includes indexes for fast analytics queries ([db/schema.ts](file://d:\DevCenter\abuilds\fina\finaflow\db\schema.ts), [db/migrations/0018_user_sessions.sql](file://d:\DevCenter\abuilds\fina\finaflow\db\migrations\0018_user_sessions.sql), [db/migrations/0019_user_sessions_cascade.sql](file://d:\DevCenter\abuilds\fina\finaflow\db\migrations\0019_user_sessions_cascade.sql)).
- **Login/logout session tracking** — `localAuth.login`, `localAuth.register`, `localAuth.logout`, and `localAuth.logoutAll` now create and close `user_sessions` rows automatically. A `finaflow_session_id` cookie lets logout update the correct session ([api/local-auth-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\local-auth-router.ts)).
- **Super admin env configuration** — `SUPER_ADMIN_ACCOUNT` env var designates which account has platform admin access; `ADMIN_ROUTE` customizes the admin path (default `admin`) ([api/lib/env.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\lib\env.ts), [.env.example](file://d:\DevCenter\abuilds\fina\finaflow\.env.example)).
- **Admin tRPC router** — new `admin` router with super-admin-only procedures for login stats, active accounts, new-user retention, session durations, plan/trial distribution, account search, SMTP config read/write, test email, and super-admin notifications ([api/admin-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\admin-router.ts), [api/router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\router.ts), [api/middleware.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\middleware.ts)).
- **Admin dashboard UI** — new `/admin` page with overview cards, login activity chart, active accounts table, all-accounts search, new users table, plan/trial charts, and SMTP configuration panel. Accessible only to users whose account matches `SUPER_ADMIN_ACCOUNT`; everyone else gets a 404 ([src/pages/Admin.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Admin.tsx), [src/components/AdminRoute.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\components\AdminRoute.tsx), [src/App.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\App.tsx)).
- **Admin navigation** — sidebar shows an "Admin" item only for super admin users ([src/components/Layout.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\components\Layout.tsx), [src/hooks/useAuth.ts](file://d:\DevCenter\abuilds\fina\finaflow\src\hooks\useAuth.ts)).
- **Welcome email on signup** — new users now receive a branded welcome email with their Account ID and login URL when SMTP is configured ([api/lib/email-templates.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\lib\email-templates.ts), [api/local-auth-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\local-auth-router.ts)).
- **Super admin signup notifications** — super admin users are notified by email and in-app notification whenever a new account registers ([api/local-auth-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\local-auth-router.ts)).
- **SMTP config management** — admin dashboard can read and update `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM`, writing changes back to `.env` for local/self-hosted deployments ([api/lib/update-env.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\lib\update-env.ts), [api/admin-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\admin-router.ts)).

### Changed
- **`localAuth.me` and `localAuth.login` responses** now include `isSuperAdmin` so the frontend can gate admin UI without an extra round trip ([api/local-auth-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\local-auth-router.ts)).

### Fixed
- **Test database setup** now applies the `user_sessions` migrations so auth integration tests continue to pass ([api/test/setup.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\test\setup.ts)).

## [Unreleased] — Transaction Abort & Deadlock Fixes

Fixed two CI-flaky database contention issues in test cleanup and business reset.

### Fixed
- **Business reset no longer aborts when budget plan tables are missing** — the budget plan operations inside `resetBusinessTransactions` ran inside a `try/catch` block within a Drizzle `db.transaction()`. When those queries failed (e.g., tables didn't exist), the Postgres transaction was silently aborted, causing all subsequent queries — including the `purchase_orders` soft-delete — to fail with "current transaction is aborted". The fix wraps the budget plan operations in a SAVEPOINT so that on failure only those operations are rolled back, allowing the enclosing transaction to continue normally ([api/lib/business-reset.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\lib\business-reset.ts)).
- **Test cleanup deadlock retry** — the `cleanupAccount` function in `local-auth-scope.test.ts` could deadlock when multiple pool connections contended for the same rows during concurrent DDL/DML across test setup and cleanup. The fix wraps cleanup in a retry loop with exponential backoff that catches Postgres deadlock errors (code `40P01`) and retries up to 3 times ([api/__tests__/local-auth-scope.test.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\__tests__/local-auth-scope.test.ts)).

## [Unreleased] — Role & Permission Enhancement, Landing-Page Fixes

Bug fix: post-login landing page, navigation filtering, and route-protection improvements for create-only permission roles.

### Fixed
- **Landing page redirect for restricted roles** — `getDefaultLandingPage` fallback changed from `/dashboard` to `/daily-sales` so employees (who only have `SALES_CREATE`) aren't sent to a page they can't access ([src/lib/permissions.ts](file://d:\DevCenter\abuilds\fina\finaflow\src\lib\permissions.ts)).
- **All page-level permission checks now use user effective permissions** — previously, 9 frontend pages (`Accounts`, `Payroll`, `Users`, `Settings`, `Businesses`, `BusinessOverview`, `Feedback`, `Debts`, `AddDebtDialog`) checked permissions using `user.role` against hardcoded role definitions, ignoring DB-level permission overrides. Now they all use `user.permissions` (falling back to `user.role`) so custom role assignments are respected ([src/pages/Accounts.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Accounts.tsx), [src/pages/Payroll.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Payroll.tsx), [src/pages/Users.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Users.tsx), [src/pages/Settings.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Settings.tsx), [src/pages/Businesses.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Businesses.tsx), [src/pages/BusinessOverview.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\BusinessOverview.tsx), [src/pages/Feedback.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Feedback.tsx), [src/pages/Debts.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Debts.tsx), [src/components/AddDebtDialog.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\components\AddDebtDialog.tsx)).

## [Unreleased] — Version 1.0.5

Permission-aware navigation, landing pages, data scoping, and the Users location-assignment bug fix.

### Added
- **Effective permissions returned by `localAuth.me`** — the `me` query now returns a `permissions` array computed from the active business role and the DB `role_permissions` table, keeping the frontend in sync with dynamic role changes ([api/local-auth-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\local-auth-router.ts), [api/middleware.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\middleware.ts), [src/hooks/useAuth.ts](file://d:\DevCenter\abuilds\fina\finaflow\src\hooks\useAuth.ts)).
- **Permission-array helpers** — `hasPermission`, `hasAnyPermission`, and `getDefaultLandingPage` now accept either a role string or an explicit permissions array so callers can use the backend-provided effective permissions ([src/lib/permissions.ts](file://d:\DevCenter\abuilds\fina\finaflow\src\lib\permissions.ts)).
- **Permission-aware landing page** — `Login`, registration, and the marketing home page now redirect authenticated users to their first accessible page using effective permissions instead of hard-coding `/dashboard` ([src/pages/Login.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Login.tsx), [src/pages/Home.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Home.tsx), [src/lib/permissions.ts](file://d:\DevCenter\abuilds\fina\finaflow\src\lib\permissions.ts)).
- **`/unauthorized` route and page** — added a dedicated unauthorized page and wired it into `App.tsx` so `ProtectedRoute` has a valid redirect target ([src/pages/Unauthorized.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Unauthorized.tsx), [src/App.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\App.tsx)).
- **`bills.enteredBy` column & migration** — added `enteredBy` to the `bills` table with an index and backfilled existing rows, enabling per-creator scoping ([db/schema.ts](file://d:\DevCenter\abuilds\fina\finaflow\db\schema.ts), [db/migrations/0017_add_bills_entered_by.sql](file://d:\DevCenter\abuilds\fina\finaflow\db\migrations\0017_add_bills_entered_by.sql)).

### Changed
- **Navigation respects effective permissions** — desktop sidebar, mobile bottom nav, and mobile hamburger menu now use the user's effective permissions, so pages like Expenses and Bills remain visible when a user has only create/pay permissions ([src/components/Layout.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\components\Layout.tsx), [src/components/MobileNavigation.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\components\MobileNavigation.tsx)).
- **Route permissions updated for create-only access** — `/expenses` and `/bills` are now accessible with create permissions, and `/accounts`/`/suppliers` accept manage permissions ([src/App.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\App.tsx)).
- **Expenses page create-vs-view gating** — create-only users see the Add Expense button and a restricted-history message; the expense list, filters, dashboard cards, and categories tab are hidden without view permission. Category management remains gated by `expenses:manage` ([src/pages/Expenses.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Expenses.tsx)).
- **Bills page create/pay gating** — users with `bills:create`/`bills:pay` can access the page and see only bills they created; the full list, summary cards, and recurring templates remain hidden without `bills:view` ([src/pages/Bills.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Bills.tsx), [api/bills-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\bills-router.ts)).
- **Dashboard quick actions gated** — quick-action links are now only shown when the user has the relevant sales, expenses, bills, wallet, or payroll permissions ([src/pages/Dashboard.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Dashboard.tsx)).
- **Bill-related alerts/notifications scoped** — `dashboard.alerts` and notification list, counts, overdue generation, and re-highlighting now hide bill-related data for users without `bills:view` ([api/dashboard-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\dashboard-router.ts), [api/notifications-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\notifications-router.ts)).
- **Expense categories query accessible to creators** — `expenses.categories` now accepts `expenses:view` or `expenses:create`, so create-only users can select categories when adding expenses ([api/expenses-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\expenses-router.ts), [api/middleware.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\middleware.ts)).
- **Users location assignment sync** — saving locations in the Assign Locations dialog now updates the active edit form state, preventing the next "Save Changes" from clearing the newly assigned locations ([src/pages/Users.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Users.tsx)).

### Fixed
- **Missing Expenses nav item for create-only roles** — effective-permission-based nav filtering ensures users with `expenses:create` see the Expenses page in both desktop and mobile menus.
- **Unauthorized landing page** — users without `dashboard:view` are no longer dumped on a broken `/unauthorized` route after login; they land on their first accessible page.
- **CI test suite failures** — added migration `0017` to the test bootstrap, mocked `useAuth` in `Home.test.tsx`, populated formerly empty test skeletons, fixed `budgets-router.test.ts` cleanup order, made `notification-scope.test.ts` slugs unique, and refactored shared-plan budget tests to use isolated plans so the full suite passes reliably.

## [Unreleased] — Role & Permission Audit & Enhancement

## [Unreleased] — Role & Permission Audit & Enhancement

### Added
- **Granular permission framework** — introduced `SALES_VIEW_OWN` (`sales:view_own`) and `EXPENSES_VIEW_OWN` (`expenses:view_own`) permissions supporting owner-only view of self-created entries across the system ([api/middleware.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\middleware.ts), [src/lib/permissions.ts](file://d:\DevCenter\abuilds\fina\finaflow\src\lib\permissions.ts)).
- **`requireAnyPermission` middleware** — backend middleware factory supporting OR-logic permission checks so procedures can be gated by multiple permission alternatives ([api/middleware.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\middleware.ts)).
- **`salesViewOwn` / `expenseViewOwn` procedure aliases** — pre-built tRPC procedure aliases for owner-only query endpoints ([api/middleware.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\middleware.ts)).
- **`dailySales.listOwn` endpoint** — owner-only list that filters by `enteredBy = currentUser.id`, accessible only to users with `SALES_VIEW_OWN` ([api/daily-sales-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\daily-sales-router.ts)).
- **Permission-aware mobile navigation** — `MobileBottomNavigation` and `MobileHamburgerMenu` now filter visible items based on the user's role permissions, matching the desktop sidebar behavior ([src/components/MobileNavigation.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\components\MobileNavigation.tsx)).
- **`ProtectedRoute` multi-permission support** — `requiredPermission` now accepts `Permission | Permission[]`; arrays use OR logic (any match grants access) ([src/components/ProtectedRoute.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\components\ProtectedRoute.tsx)).

### Changed
- **Employee role restricted** — reduced from 11 permissions to a single permission `SALES_CREATE`, blocking access to dashboards, bills, reports, expenses, suppliers, M-PESA, debts, calendar, and all other modules ([api/middleware.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\middleware.ts), [src/lib/permissions.ts](file://d:\DevCenter\abuilds\fina\finaflow\src\lib\permissions.ts)).
- **`/daily-sales` route gated by OR logic** — now accessible to users with `SALES_VIEW`, `SALES_CREATE`, or `SALES_VIEW_OWN` ([src/App.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\App.tsx)).
- **Daily Sales sidebar/mobile nav item** — shown when user has `SALES_VIEW`, `SALES_CREATE`, or `SALES_VIEW_OWN` ([src/components/Layout.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\components\Layout.tsx), [src/components/MobileNavigation.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\components\MobileNavigation.tsx)).
- **DailySales page conditional rendering** — dynamically selects `dailySales.list` vs `dailySales.listOwn` based on permissions; hides the sales list, filters, and empty state when the user has only `SALES_CREATE` ([src/pages/DailySales.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\DailySales.tsx)).

## [Unreleased] — Payment-Method-Location-Permission Remediation

### Added
- **Batch authorization in `setUserLocations`** ([api/users-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\users-router.ts)) — replaced per-location `requireAuthorizedLocation` loop with a single batched check via `getAuthorizedLocationIds` (A3). Reduces N+1 auth queries to 1.
- **`businessId` guard on `paymentMethods.update` / `delete`** ([api/payment-methods-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\payment-methods-router.ts)) — both mutations now scope their `where` clause to the current business, preventing cross-tenant modification (A4).
- **Unconditional `businessId` filter in `paymentMethods.byLocation`** ([api/payment-methods-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\payment-methods-router.ts)) — returns empty early when no business context is available, instead of dropping the filter (A5).
- **Pre-check default location in Manage Locations dialog** ([src/pages/Users.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Users.tsx)) — `openLocationsDialog` now accepts a `legacyLocationId` parameter; when `locationIds` is empty, the dialog pre-checks the legacy single-location value (B1).
- **`onError` handler on `updateLocLink` mutation** ([src/pages/Accounts.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Accounts.tsx)) — added `onError` toast matching sibling pattern (D2).
- **Test coverage for location enforcement** ([api/__tests__/user-location-enforcement.test.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\__tests__\user-location-enforcement.test.ts)) — 4 new tests covering owner/admin auto-assignment, unauthorized location rejection, and `locations.list` authorization filtering (Phase E).

### Changed
- **`assignOwnerToAll` renamed to `assignCurrentOwnerToAllLocations`** ([api/locations-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\locations-router.ts), [src/pages/Locations.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Locations.tsx)) — clearer name reflecting that it assigns the current owner to all locations (D5).
- **`assignCurrentOwnerToAllLocations` guard upgraded to `settingsManage`** ([api/locations-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\locations-router.ts)) — aligns mutation guard with `locations.create/update/delete` (A1).
- **Enriched `assignCurrentOwnerToAllLocations` response** ([api/locations-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\locations-router.ts)) — returns `assignedLocationIds` in the response payload (D4).
- **`locations.create` auto-assigns admins** ([api/locations-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\locations-router.ts)) — admins are now auto-assigned to branches they create, matching owner behavior (C2).
- **`locations.list` filtered by authorization** ([api/locations-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\locations-router.ts)) — results are now intersected with `getAuthorizedLocationIds`, transparent for owner/admin but narrowing for non-admin users with enforcement ON (D1).
- **`permissions.updateUserRole` authorization** ([api/permissions-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\permissions-router.ts)) — validates all requested `locationIds` against `getAuthorizedLocationIds` before assignment; uses `syncUserLocationAssignments` instead of hand-rolled loop (A2).
- **Removed synthetic `locationIds` fallback in `users.list` / `permissions.listUsers`** ([api/users-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\users-router.ts), [api/permissions-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\permissions-router.ts)) — returns only real `user_locations` rows; exposes legacy value as `legacyLocationId` (C1).

### Documentation
- **Junction re-validation decision documented** ([api/payment-methods-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\payment-methods-router.ts)) — comment explaining why re-validation inside the update is skipped (D3).

### Files
- **Modified** — `api/locations-router.ts`, `api/users-router.ts`, `api/permissions-router.ts`, `api/payment-methods-router.ts`, `src/pages/Users.tsx`, `src/pages/Accounts.tsx`, `src/pages/Locations.tsx`, `api/__tests__/user-location-enforcement.test.ts`

## [Unreleased] — Employee Username Improvement & User Profile Page

### Added
- **Smart employee username generation** ([api/employees-payroll-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\employees-payroll-router.ts)) — `buildEmployeeUsername(fullName, businessName, isTaken)` now uses the employee's first name as the username instead of the old `emp_phone` pattern. If the first name is taken in the account, it falls back to `{first3BizChars}_{firstName}` (e.g. `gen_nitram` for business "General" + first name "Nitram"), then numbered variants. The `create` mutation performs uniqueness checking with a bounded retry loop against the DB. No more `emp_` prefix.
- **User profile page** ([src/pages/Profile.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages/Profile.tsx)) — a new `/profile` route with an edit form for username, name, email, and phone. The username field validates uniqueness across the account. A "Change Password" dialog is also available. When visiting with `?id=` (from the Team page), the profile shows a read-only view of another user's info.
- **Self-service profile update endpoint** ([api/users-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\users-router.ts)) — `users.updateProfile` uses `authedQuery` middleware so any authenticated user can update their own profile. Username uniqueness is enforced against the account's existing users.
- **Sidebar clickable user area** ([src/components/Layout.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\components\Layout.tsx)) — both desktop and mobile sidebar user info panels now link to `/profile` with a hover state.
- **View Profile on Team page** ([src/pages/Users.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Users.tsx)) — a `UserCircle` button in each user row navigates to `/profile?id={userId}` for quick profile lookup.

### Changed
- `buildEmployeeUsername` is now async and accepts `(fullName, businessName, isTaken)` instead of `(phone, fullName)` — all call sites and tests updated accordingly.

### Files
- **Added** — `src/pages/Profile.tsx`
- **Modified** — `api/employees-payroll-router.ts`, `api/users-router.ts`, `src/components/Layout.tsx`, `src/pages/Users.tsx`, `src/App.tsx`, `api/lib/__tests__/user-references.test.ts`, `e2e/__tests__/user-management-flow.test.ts`

## [Unreleased] — Role Sync & Login Redirect Fix

### Added
- **Role-sync endpoints** ([api/permissions-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\permissions-router.ts)) — `getUserBusinessRole`, `updateUserBusinessRole`, `verifyRoleSync`, and `getRoleChangeLog` queries/mutations provide a single backend source of truth for user role assignments. `listUsers` now returns `businessRoles` (a `Record<number, string>` mapping each business ID to its per-business role) alongside the existing `businessIds`.
- **Role-cascade in user management** ([api/permissions-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\permissions-router.ts)) — `updateUserRole` cascades global role changes to every active `user_businesses` row and fixes the broken `logAuditEvent` call to use the correct `logAudit` function.
- **Role-cascade in user section** ([api/users-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\users-router.ts)) — the `update` mutation now synchronizes the `user_businesses.role` column when the global `users.role` changes, keeping both UI sections in lock-step.
- **`RoleSyncBadge` and `RoleChangeLog` components** ([src/pages/Users.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Users.tsx)) — inline badge showing "In sync" / "Needs sync" per user, plus a timestamped audit log picker for administrators.
- **Audit log UI** ([src/pages/Users.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Users.tsx)) — new "Role Change Audit Log" card in the Businesses tab lets admins pick a user and see timestamped before/after role history from the `audit_log` table.
- **Sync column in Businesses tab** ([src/pages/Users.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Users.tsx)) — each user row now shows a Sync status badge and per-business role badges; the role dropdown calls `updateUserBusinessRole` immediately.

### Fixed
- **Post-login redirect returning to `/login`** ([src/pages/Login.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Login.tsx), [src/providers/trpc.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\providers\trpc.tsx), [src/hooks/useAuth.ts](file://d:\DevCenter\abuilds\fina\finaflow\src\hooks\useAuth.ts)) — two root causes worked in tandem: (1) `gcTime: 0` caused auth data to be garbage-collected immediately when the Login page unmounted during navigation; (2) `invalidate()` only marks queries as stale but leaves the cached `null` data, so ProtectedRoute saw stale unauthenticated data and redirected before the refetch completed. Fixed by raising `gcTime` to 300s / `staleTime` to 30s in QueryClient defaults, removing the `gcTime: 0` override from `useAuth()`, and using `utils.localAuth.me.reset()` before `navigate("/dashboard")` to clear the stale cache entry entirely.
- **`logAuditEvent` runtime crash** ([api/permissions-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\permissions-router.ts)) — the `updateUserRole` mutation was calling an undefined `logAuditEvent` function. Changed to `logAudit` with the correct parameter shape (`resource`/`resourceId` instead of `entityType`/`entityId`).
- **Cross-tenant notification leak** ([api/notifications-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\notifications-router.ts)) — `generateOverdueNotifications` and `autoReHighlight` now scope overdue-bill queries to the caller's current business locations using `getCurrentBusinessLocationIds()`. Previously, a user could generate notification rows for overdue bills belonging to other businesses in the database. Regression test at `api/__tests__/notification-scope.test.ts` proves a Business A user cannot be notified about Business B's overdue bills.

### Removed
- **Over-engineered role-sync hooks** (`src/hooks/role-sync/`) — removed 5 files implementing in-process pub/sub (`emitRoleSync`/`useRoleSync`), cross-tab `BroadcastChannel` bridge (`useRoleSyncFromOtherTabs`/`broadcastRoleSyncToOtherTabs`), and exponential-backoff retry helper (`runWithRetry`). These were unnecessary because tRPC's `utils.invalidate()` is the built-in synchronization mechanism — calling it after a mutation automatically refetches every component using the same query. Cross-tab sync is already handled by React Query's `refetchOnWindowFocus: true` (configured in `trpc.tsx`). Failed mutation retries are handled natively by the tRPC client.

### Files
- **Modified** — `api/permissions-router.ts`, `api/users-router.ts`, `src/pages/Login.tsx`, `src/pages/Users.tsx`, `src/providers/trpc.tsx`, `src/components/ProtectedRoute.tsx`

## [Unreleased] — Employee Management: User Sync, Safe Deletion, and Status Metrics

### Added
- **Employee → user auto-provisioning on creation** ([api/employees-payroll-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\employees-payroll-router.ts)) — `buildEmployeeUsername(phone, fullName)` derives a unique username (`emp_<last-9-digits-of-phone>`, else `emp_<slug-of-name>`), and the `create` mutation now creates a `users` row (employee role, same phone) and a `userBusinesses` link in the same transaction. The frontend ([src/pages/Payroll.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Payroll.tsx)) captures the resulting username + one-time password and surfaces them in a credentials dialog.
- **Referential-integrity helper for user deletion** ([api/lib/user-references.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\lib\user-references.ts)) — `findLinkedRecordsForUser(userId)` counts references across 19 user-linked tables with soft-delete awareness. Returns a `UserDeletionCheck` with `blockingGroups` / `informationalGroups`; `formatLinkedRecordsMessage` produces human-readable multi-line output.
- **Safe-delete + disable/enable endpoints** ([api/users-router.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\users-router.ts)) — `users.delete` refuses to drop a user that has blocking linked records, throws `TRPCError` with `code: "USER_DELETION_BLOCKED"` and structured `cause` payload. Self-delete is rejected. New `users.disable` and `users.enable` mutations flip `users.isActive` and write `auditLog` rows. `users.getDeletionCheck` and `users.getStatusMetrics` are exposed as pre-flight queries.
- **UI: per-user Disable/Enable + blocked-deletion fallback + metrics tab** ([src/pages/Users.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Users.tsx)) — each row gets Disable/Enable actions. The delete mutation now consumes the structured `USER_DELETION_BLOCKED` error and offers a "Disable instead" fallback with record counts. A new "Account Metrics" tab renders per-business status counts.
- **Tests** — 8 unit tests for username builder + message formatter ([api/lib/__tests__/user-references.test.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\lib\__tests__\user-references.test.ts)) and 4 integration tests covering no-linked-records, business memberships, and sales records ([api/__tests__/user-deletion-flow.test.ts](file://d:\DevCenter\abuilds\fina\finaflow\api\__tests__\user-deletion-flow.test.ts)). Vitest include list extended with `e2e/` folder.

### Changed
- **Employee creation payload** ([src/pages/Payroll.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Payroll.tsx)) — the success path now expects `createdEmployee` with `username` + `initialPassword`, opens a credentials dialog, and resets form state only after the owner closes the dialog.

### Fixed
- **Risky hard-delete on user accounts** — business owners could previously drop any user they had created, which silently destroyed historical records. The router now blocks deletion with linked records and offers `disable` as the safe alternative.
- **Employee payroll assignment without a user account** — payroll advances and salary payments now have an authoritative user target because every employee is created with a `users` row alongside the `employees` row.

### Files
- **Added** — `api/lib/user-references.ts`, `api/lib/__tests__/user-references.test.ts`, `api/__tests__/user-deletion-flow.test.ts`, `e2e/__tests__/user-management-flow.test.ts`
- **Modified** — `api/employees-payroll-router.ts`, `api/users-router.ts`, `src/pages/Payroll.tsx`, `src/pages/Users.tsx`, `vitest.config.ts`

## [Unreleased] — Auth Workflow: Tabbed Switcher, Mobile Touch Targets, and Returning-User CTAs

### Added
- **Persistent Sign In / Sign Up tab pair on `/login`** ([src/pages/Login.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Login.tsx)) — a top-level `intent` state plus a tablist (`role="tablist"`, `aria-label="Authentication mode"`) now renders regardless of whether the user is on the account-lookup, credentials, or signup step. Users are no longer trapped in the registration flow because the Sign In tab is missing; the same tab pair appears from the home page, from a deep-link to `/login?type=partner`, and from the mobile Sign In button in the header. Switching tabs preserves the user's existing form state — no re-typing of the account name, email, or password.
- **Prominent, persistent Sign In button + tabbed auth control in the home header** ([src/pages/Home.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Home.tsx)) — the previously cramped `Sign In` + `Get Started` button row has been replaced with a single segmented control (`role="tablist"`, `data-testid="header-auth-tabs"`) that mirrors the same Sign In / Sign Up tab pair used on `/login`. A dedicated `Join as Partner` chip with a 44px touch target sits next to the tab pair on medium-and-up viewports. The accidental-click problem between the Sign In and Sign Up buttons is gone because the two options now share a single bordered container with mutually-exclusive active states.
- **Mobile Sign In button outside the hamburger menu** ([src/pages/Home.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Home.tsx)) — a separate, prominent Sign In button (`data-testid="header-mobile-signin"`, 44px min-height) is always visible from `sm:` upward, so users can sign in on phones without opening the menu. The hamburger now only contains marketing links, the Get Started CTA, and the Join as Partner CTA — Sign In is never buried.
- **"Already have an account? Sign In" full-width CTAs** — added in three places: directly under the Sign Up submit button on `/login` (`data-testid="account-cta-signin"`, 48px min-height), below the primary Get Started Free + Join as Partner buttons in the hero section (`data-testid="hero-account-cta"`, 48px min-height), and under the Partner Program section (`data-testid="partner-account-cta"`) using translucent styling so it stays legible against the dark gradient background.
- **Password visibility toggles with `aria-pressed` state** — the credentials form's password input, the signup form's password input, and the confirm-password input each render an Eye / EyeOff toggle (`aria-label`, `aria-pressed`) sized to a 44px touch target so the affordance is reachable on mobile without occluding the field.
- **Native HTML `autoComplete` hints across every auth input** — `username` on the account ID and username fields, `current-password` on the credentials form, `new-password` on signup + confirm, `name` on the full-name field, `email`, `tel`, and `organization`. Password managers can now offer to fill returning users.
- **Improved in-line error messaging** — failed logins and account lookups now render the error message both in a Sonner toast AND directly under the affected field with a red `X` icon and `role="alert"`, so users who dismissed the toast still see what went wrong.

### Changed
- **Login flow tab semantics** ([src/pages/Login.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Login.tsx)) — introduced an `Intent` type ("login" | "signup") that sits above the existing `accountLookup` / `credentials` / `signup` step state. Toggling the intent tab clears stale error surfaces but never wipes form data.
- **Home header navigation grouping** ([src/pages/Home.tsx](file://d:\DevCenter\abuilds\fina\finaflow\src\pages\Home.tsx)) — marketing nav links collapse into a single `lg:` viewport (was `md:`) so the tabbed auth control + partner CTA can always sit in the top-right even on tablets.

### Fixed
- **Sign In tab missing on the registration page** — users on `/login?type=partner` or `/login?type=standard` previously saw no path back to Sign In without manually editing the URL.
- **Header Sign In button hidden behind the mobile hamburger** — the small text-style "Sign In" link was only visible at `md:` viewports, forcing phone users to open the menu.
- **Sign Up submit button below WCAG 2.1 48x48 touch target** — the previous `Button` defaulted to `h-9` (36px). The Sign Up submit button is now `min-h-[52px]`.

### Files
- **Modified** — `src/pages/Login.tsx`, `src/pages/Home.tsx`
- **Added** — `src/pages/__tests__/Login.test.tsx`, `src/pages/__tests__/Home.test.tsx`

## [Unreleased] — Multi-Location Assignment & Role Synchronization

### Added
- **Multi-location assignment support** — Users can now be assigned to multiple locations with a primary designation. The new `user_locations` junction table supports many-to-many relationships between users and locations.
- **Audit logging for role changes** — All role and location assignment changes are now logged with the `logAuditEvent` function, tracking what changed, who made the change, and when.
- **Role synchronization across tables** — When a user's role is updated, the change is automatically synchronized to the `userBusinesses` junction table to maintain consistency.

### Changed
- **Users list endpoint** — Now returns `locations` array for each user containing `{ locationId, isPrimary }` objects instead of just a single `locationId`.
- **User creation** — Now supports `locationIds` array for multi-location assignment. The first location in the array is marked as primary.
- **User update** — Now supports `locationIds` array for updating multi-location assignments. All existing assignments are deactivated and replaced with the new set.

### Fixed
- **Role synchronization defect** — Fixed the issue where updating a user's role in the user management interface would not reflect in the business section's role selector. The `updateUserRole` mutation now synchronizes role changes to the `userBusinesses` table.
- **Audit trail gaps** — All user modifications (create, update, delete, role change) are now logged with comprehensive audit events.

### Database
- **New table: `user_locations`** — Junction table with columns: `id`, `userId`, `locationId`, `isPrimary`, `isActive`, `assignedAt`, `assignedBy`.
- **Migration: `0013_user_locations.sql`** — Creates the table, indexes, and migrates existing single-location assignments.
- **Schema updates** — Added `userLocations` table definition and `UserLocation` type to `db/schema.ts`.

### API Changes
- `users.list` — Returns users with `locations` array.
- `users.get` — Returns user with `locations` array.
- `users.create` — Accepts `locationIds` array.
- `users.update` — Accepts `locationIds` array for multi-location updates.
- `users.getUserLocations` — New endpoint to fetch location assignments for a user.
- `permissions.updateUserRole` — Now synchronizes role to `userBusinesses` and logs audit events.

### Files Modified
- `db/schema.ts` — Added `userLocations` table definition.
- `db/migrations/0013_user_locations.sql` — New migration for multi-location support.
- `api/users-router.ts` — Updated to support multi-location assignments.
- `api/permissions-router.ts` — Fixed role synchronization and added audit logging.
- `api/lib/audit.ts` — Already had `logAuditEvent` function.

## [Unreleased] — Hero Headline Rotation: 3× Slower

### Changed
- **Hero headline + subtitle rotation interval tripled** — The `rotationMs` default in [RotatingHeadline.tsx](file:///d:\DevCenter\abuilds\fina\finaflow\src\components\landing\RotatingHeadline.tsx) bumped from `5500` to `16500` (5.5s → 16.5s, exactly 3× as requested). The same five A/B variations now stay on screen long enough to actually be read, with the crossfade animation duration unchanged at 0.55s. The total cycle through all five variations is now ~82s (was ~27.5s), giving each headline a real chance to land instead of flickering past. The 0.55s enter/exit blur-and-slide motion stays — only the dwell time between variations changed.

### Files
- `src/components/landing/RotatingHeadline.tsx` — `rotationMs` default `5500` → `16500`

## [Unreleased] — Hero Headline: Simplified Wording + Industry Variations

### Changed
- **Hero headlines restructured to single-line** — The 4 two-line variations (line1 + line2 with a gradient accent) were the root cause of the "headline bleeding into subtitle" overlap. Swapped to a single-line structure with a single `headline` field, so the headline always renders as one wrapped line on mobile or one straight line on desktop. Gradient direction flipped from `bg-gradient-to-br` (diagonal) to `bg-gradient-to-r` (horizontal) which reads more naturally on a single line. Font size retuned from `text-[2.5rem] md:text-[3.5rem]` to `text-[1.75rem] md:text-[2.75rem]` — slightly smaller so the longer variations don't dominate the hero. Headline container `min-h` bumped to `min-h-[6.5rem] md:min-h-[3.75rem]` to accommodate the longest variation on mobile without layout shift.
- **Headline text rewritten for directness** — Old "Your Business Finances, / Finally Made Simple" → new "Business Finances finally made simple". Old "Losing Track of Your / Bills and Expenses?" → new "Losing track of bills and expenses". Old "See Every Shilling. / In Real Time." → new "See every coin in real time". The conversational lowercase ("finally", "every", "in") and tighter phrasing cut the hero message in half — punchier, less corporate, fewer syllables before the value prop lands.

### Added
- **`construction` headline variation** — "Construction Expenses, finally at your fingertips" with a project-level subtitle ("Track every shilling across materials, labor, and subcontractors — with project-level visibility. No more guessing where the budget went, no more end-of-month pile of receipts to reconcile."). Targets the construction / contractor segment where job-costing and project visibility are the primary pain.
- **`budget` headline variation** — "Budgeted Expenses, finally Aligned." with a budget-discipline subtitle ("Plan it, track it, stay on it. Finaflow keeps every department aligned to the same budget in real time — with variance alerts before you blow past the line, not after."). Targets finance leads who care about plan-vs-actual.
- The hero now rotates through **5 A/B variations** total (pain-point, aspirational, clarity, construction, budget) on a 5.5s cycle, so the same visitor sees five different value propositions in one session.

### Files
- `src/components/landing/RotatingHeadline.tsx` — switched from `{ line1, line2 }` to `{ headline }`, added construction + budget variations, horizontal gradient, smaller font, bigger mobile min-h
- `src/components/landing/__tests__/RotatingHeadline.tsx` — switched from `{ line1, line2 }` to `{ headline }`, added construction + budget variations, horizontal gradient, smaller font, bigger mobile min-h
