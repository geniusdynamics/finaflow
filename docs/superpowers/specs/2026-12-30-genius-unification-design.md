# Genius ID, provisioning and the FinaFlow handoff

**Date:** 2026-12-30

**Status:** Draft, deferred after [all open specifications in both products, including marketing](README.md#queue-gate).

**Owners for review:** FinaFlow, FinaBill, Genius ID, finance and security.

## Goal

A staff member opens `https://fina.africa/flow`, chooses a business, records
an expense with its receipt and follows any required approval through to the
books. Switching businesses changes every permission, record and balance on
screen. A migrated business keeps its history, integrations and one writer.

**FF-01 — Ownership.** FinaBill will host the distinct FinaFlow experience
as `module-finaflow` through its modular plugin system. The **wire key is
`finaflow`**. This repository specifies the receiving side, legacy continuity,
export and parity checks. The module, private distribution, commercial
catalogue, collection, entitlement and grant writes belong to the host and
identity authorities. FinaFlow consumes their decisions. This design adds no
runtime, route, migration, configuration, plugin package or billing path.

Before handoff, the standalone application remains authoritative for its
businesses. After handoff the host serves the migrated scope. Never install
two active provisioning receivers or charge twice. Keep ordinary supplier
subscriptions and their payments distinct from buying access to FinaFlow.

## Decisions required before implementation

These gates follow the queue gate. Record owner decisions and interoperable
fixtures before scheduling any implementation. A draft contract cannot
establish that a service, domain or permission is available.

| Gate | Required evidence |
| --- | --- |
| D1 · Identity | FinaBill documents the Genius ID setup on Zitadel. The identity owner confirms one exact discovery issuer, FinaFlow client, callbacks, API audience, signing keys, grant checks and revocation behavior. Agree the email claim representation and recovery policy for phone-only staff. The suite and Workspace designs name `https://genius.africa`; onboarding and the `GENIUSID_*` convention use `https://id.${ROOT_DOMAIN}` (`https://id.genius.africa`). Compare discovery `issuer` and signed `iss` in the intended environment. Pin one value; never accept both, follow aliases or derive trust from a request. |
| D2 · Wire | Controller and receivers agree action fields, package/limits catalogue, event and transaction uniqueness, response codes, retry budget and revision ordering. Workspace describes `/api/provisioning` and small integer revisions. Resolve whether siblings require a transaction ID on every action, return `409` for stale lifecycle or order paid credits separately. FinaFlow requires the internal path, epoch milliseconds and stale no-op below. Verify Drive's contract separately; generic OIDC configuration supplies no shared provisioning guarantee. No automatic path fallback or cross-module interpretation. |
| D3 · Authorization | Agree exact app and role vocabulary, quota defaults for absent products and independent membership and grant checks. Approve a fresh controller-signed org snapshot mapping each module to its last relevant effective revision, including proof validation, expiry, reconciliation deadline and escalation owner. Demonstrate suspension and revocation across sessions, keys and workers. Initial scope is business only. Any personal service requires a separately ratified signed subject mapping and privacy tests. |
| D4 · Host | Confirm private Genius-only module eligibility, origin routing, isolation, SDK compatibility, receipt storage and authenticated export/import. Review rights and [license obligations](../../../LICENSE) before porting code or assets. Keep private packages, registry details and credentials out of public deliverables. |
| D5 · Finance and operations | Approve the expense approval policy, posting and reversal rules, source and destination mappings, retention, recovery objectives, reconciliation and single-writer cutover. Name the authority for each integration and every in-flight operation. Prove a restore and a reverse transfer before accepting writes. |

## Identity and tenant boundaries

**FF-02 — Sign-in.** Use Genius ID (Zitadel), including Google through
Genius ID. Give FinaFlow its own registered client. A merchant-configured
Zitadel connector, other app client, shopper account or API key cannot
select the issuer, supply keys or sign in a Genius user. FinaBill merchant
shoppers keep phone OTP, email or guest checkout there; never register them
in Zitadel or import shopper sessions here.

Use authorization code with PKCE S256, exact redirect URI, one-use expiring
state and nonce bound to the browser, target, expected subject on switch and
approved local return path. Validate token purpose, algorithm, signature
against pinned discovery keys, issuer, audience, authorized party where
applicable, expiry and validity times. Validate the ID token nonce for login;
authorize API use only with the intended access token. Fetch UserInfo over
TLS with that token. Require one identical subject across these sources and
matching authorization data on the access token and UserInfo. Rotate the
server session; retain host-only Secure, HttpOnly, SameSite cookies and CSRF
and origin checks on browser mutations. Never put bearer tokens in URLs,
browser storage, launcher properties or logs.

**FF-03 — Claims.** Synthetic application claims, omitting standard token
validation fields. The role shown is illustrative until D3.

```json
{
  "sub": "user-01",
  "email": "owner@example.invalid",
  "urn:zitadel:iam:org:id": "org-01",
  "genius_entitlements": {
    "org_id": "org-01",
    "org_name": "Example Studio",
    "context": "business",
    "rev": 1735550400123,
    "apps": ["finabill", "finaflow", "bonga"],
    "roles": ["finaflow:owner"],
    "quotas": {
      "drive_gb": 100,
      "workspace_seats": 10,
      "bonga_handle": "bon.ga/example",
      "bonga_tier": "pro"
    }
  }
}
```

Require nonempty strings for subject, organization ID and name; both org
IDs must equal the verified selection. Treat `email` as contact data only.
Never link by email or phone alone, even if verified. For phone-only staff,
require D1 to specify how both sources represent an unavailable email and
how to recover the account. Until agreed, keep those identities on their
authorized legacy path and block enrollment. Never invent an address or
substitute a shopper OTP. The identity key remains `(issuer, sub)`.

Accept `business` or `personal` as context values. Require an exact positive
integer `rev`, string arrays for apps and roles, nonnegative integer storage
and seats, and a string tier. `bonga_handle` is a string such as
`bon.ga/example` or `null` when no handle is assigned, including customers
without Bonga. Zero sibling quotas and a null handle are valid. Require
`finaflow` among the apps and an approved applicable FinaFlow role;
no other paid product is a prerequisite. Read only flattened
`genius_entitlements`; never parse raw project role keys, combine grants
from different responses or infer FinaFlow capacity from another app's
quotas. Missing or inconsistent required claims deny entry.

**FF-04 — Stable mapping.** The [current schema](../../../db/schema.ts)
uses businesses, accounts and local users. The following are proposed
additive mappings, with the issuer pinned for the deployment:

| Mapping | Constraint and migration rule |
| --- | --- |
| Principal | Bind unique `(issuer, sub)` to a verified `users.id`; `genius_user_id` is the opaque `sub`. Preserve `unionId`, usernames, IDs and historical actors. Require proof of both identities and audited consent for an existing link. Quarantine collisions; never auto-merge by email or phone. |
| Organization | Add `genius_org_id VARCHAR(64) UNIQUE` to an organization mapping. Each dedicated business org maps to exactly one verified `businesses.id`, unique for that binding. Keep local and destination IDs in a durable crosswalk. Never substitute a payer, slug or location for an org. |
| Membership | Enforce `UNIQUE (organization_id, genius_user_id)` referencing the organization and linked principal. Keep `user_businesses` membership and role, `user_locations` assignments and `partner_allocations` restrictions. One subject can belong to many businesses with different roles. Resolve duplicate or contradictory legacy memberships before linking. |
| Account | Match `businesses.accountId` and stable owner `users.accountId` to `customer_accounts.accountId` under the [instance inventory rules](../../instance-api.md). A switch can change `users.accountRefId` and `currentBusinessId`; neither establishes ownership. Never collapse businesses under one payer. |
| Personal | `genius-consumer` is one shared organization. Any future private data, bindings, receipts, jobs, revisions, caches and access must key on `(issuer, consumer org, sub)`. Never list other consumers or store per-person grants or balances on the shared org. Deny personal launches and provisioning until D3; never fall through to a business. |

**FF-05 — Effective access.** Intersect a current upstream grant, enabled
module, effective package and active local rights for every protected
operation. Apply [permission and allocation checks](../../../api/middleware.ts),
business and location ownership, soft deletion, account and user status,
and [billing holds](../../../api/lib/account-access.ts). Preserve owner/admin
billing-only recovery and blocked staff restrictions. Disabled or demo
businesses and demo accounts cannot enroll, acquire paid access, migrate
or write to a real tenant. A local sign-in must never bypass a migrated
target's restrictions. Keep unconverted customers' existing login.

Use a current controller-signed org snapshot (D3), verified for the pinned
issuer, target org, audience and validity window. It maps each module to
its last relevant effective revision. This is a server-side reconciliation
proof; add no token or UserInfo claim keys. Match the org-wide claim `rev`
to the current snapshot revision. Deny and refresh once for stale claims;
reconcile a newer claim before use. Compare **only the snapshot's required
`finaflow` revision** to the local `last_applied_rev` (FF-09).

- Equal: verify the binding, package, limits and suspension state agree.
  Check the subject's active membership and current grants independently;
  the snapshot alone never authorizes a user.
- Required revision higher: block pending the signed FinaFlow update. A
  future grant in a token cannot expand access. Local revision higher,
  missing mapping or contradictory state: deny and reconcile; never regress.
- Example: the org advances from `1735550400123` to `1735550400124` for
  another app only. The signed snapshot still requires `1735550400123`
  for FinaFlow. If local state matches and the subject remains authorized,
  continue immediately without a FinaFlow event, a new grant or a module
  floor change. Track the confirmed org revision separately.

Apply revocations immediately. Until the agreed proof is available, fail
closed with a retryable error, retry within D3's deadline and escalate on
expiry. Recheck on recovery; never leave a permanent mismatch lock or
grant access on timeout. Never provision from login. Recheck
current grants, including removals independent of lifecycle changes, on
requests, inside writes and before worker effects. Fail closed if freshness
cannot be established. Revoke affected sessions and queued authority on
unlink, suspension or grant loss. Keep a service principal's scope separate
from a user's interactive session.

**FF-06 — Launcher and switch.** Integrate `@genius/topbar` using
`<genius-topbar>` with a keyboard-accessible nine-dot launcher, current
FinaFlow context, permitted organizations, Account, switch and sign-out.
Supply sanitized display data only. Restrict destinations to approved HTTPS
origins and paths. Creation and purchase go to Account. For unauthorized
or merchant installations, omit private module listings, manifests, assets
and actions; enforce that restriction again at the server.

Treat `?org_id=` as a hint only. Freeze writes, cancel requests and uploads,
clear queries, selected location, receipt previews, subscriptions and saved
tenant state, and discard late results by session generation across tabs.
Never transfer an unsent draft to a new business. Attempt `prompt=none` once
with scope `openid profile email urn:zitadel:iam:org:id:{org_id}` and the
intended audience. Verify the same subject and requested context afresh,
rotate the session and reload scoped data. On interaction-required offer
interactive sign-in; cancellation, mismatch or launcher failure leaves a
safe selector or sign-out with no tenant data and no redirect loop.

## Signed provisioning receiver

**FF-07 — Transport.** The sole active receiver for a target accepts
`POST /api/internal/provisioning` over TLS from the authorized FinaBill
controller. Isolate by environment, sender and module with a dedicated
server-held key, bounded key rotation overlap, rate and body limits.
Accept only uncompressed UTF-8 JSON. Do not accept a session, bearer key,
generic connector signature or existing `X-Fina-Signature` here. Reject
missing, duplicate or malformed signature headers before processing.

- `X-Genius-Timestamp`: canonical unsigned decimal ASCII Unix seconds.
  Reject a sign, padding, fractions, overflow or absolute clock skew
  greater than 300 seconds.
- `X-Genius-Signature`: `sha256=` followed by 64 lowercase hexadecimal
  characters. HMAC-SHA256 input is the exact timestamp header bytes, one
  ASCII `.` and the exact raw UTF-8 request body. Compare fixed-length MACs
  in constant time before parsing JSON. No reserialization or trimming.
- Reject duplicate JSON keys, malformed types and ambiguous IDs. Validate
  target ownership against an independently authorized binding or approved
  enrollment before any mutation. A valid signature alone cannot remap an
  existing business, owner or payer.

Synthetic signing fixture: ASCII key `synthetic-flow-key`, fixed clock and
`X-Genius-Timestamp: 1735550400`, body **209 bytes** on one line without LF.

```json
{"event_id":"evt-flow-01","transaction_id":"tx-flow-01","module_key":"finaflow","action":"create","rev":1735550400123,"genius_org_id":"org-01","owner_genius_user_id":"user-01","package_code":"pro","limits":{}}
```

`X-Genius-Signature: sha256=55ad13ed663501875046cdf7a15c6feb37e6b99a110662c7e2b349661ea439ad`

**FF-08 — Envelope and effects.** Require immutable nonempty `event_id`,
`module_key` equal to `finaflow`, `action`, `genius_org_id`,
`owner_genius_user_id` and `rev` (positive, exactly representable integer
epoch milliseconds, monotonically increasing per target). The controller
sends a stable `transaction_id` on all actions; it is mandatory for credits.
Validate nonempty `package_code` and typed `limits` against the agreed
catalogue for create and package change. The fixture assumes an approved
`pro` package with no overrides; `{}` never means unrestricted access.

| Action | Permitted result for an authorized newer event |
| --- | --- |
| `create` | Establish or complete one approved binding and its package. Keep existing IDs, data and any suspension. No automatic account linking, ownership change, grant write or payment. |
| `suspend` | Deny operational access and effects immediately, including pending approvals and queued writes. Preserve history, receipts, links, ledger, files and recovery access. Before create, persist a disabled record and revision for the verified target. |
| `unsuspend` | Clear only the module suspension after a complete binding, verified current order and valid package. Keep all other holds and recheck grants. Never replay approvals, charges or postings automatically. |
| `changePackage` | Replace approved limits prospectively. Preserve suspension and over-limit data; block new excess use. Never apply a plan to other businesses sharing the account. |
| `topUpCredits` | Unsupported here. The shared `credit_topup` contains `credit_type` (`sms_units`, `whatsapp_credits` or `email_quota`), `amount` and `currency`. Return `422` with no fulfillment or revision change, including for a late payment. |

Reject other modules and unknown actions with `422` and no business effect.
An unsupported delivery cannot become a successful duplicate or a stale
success. Keep any paid obligation visible at the controller for reconciliation
with the rightful recipient by the same transaction ID. Never consume the
credit, advance a credit cutoff, retry it as a lifecycle event or silently
discard it because a newer suspension arrived.

**FF-09 — Atomicity and ordering.** Keep one `last_applied_rev BIGINT`
(initially zero) per verified business organization and module across all
subscriptions, renewals, replacements and writer changes. The controller
serializes the effective aggregate state. A bundle change assigns one target
revision to every affected product, with a distinct `event_id` per delivery
to each module, stable across retries. Unaffected modules retain their last
effective revision in the signed snapshot and require no delivery. Never
derive order from arrival, wall-clock time at the receiver or a
subscription-local counter.

1. After authentication and validation, serialize the target in a database
   transaction, including first creation. Check the durable unique event
   receipt by sender and `event_id`, with raw-body digest, module, target,
   action, transaction, revision and result. Concurrent losers reread after
   commit. An identical committed event returns `200` with its prior outcome;
   reuse with different bytes or target returns `409` and raises an alert.
2. A new lifecycle event with `rev <= last_applied_rev` is a recorded
   `200` no-op. Never regress state. Flag conflicting equal revisions for
   reconciliation. An unresolved possible suspension independently blocks
   access until the controller proves a later explicit release. A newer
   suspension takes effect even if enrollment is incomplete.
3. For enabling or package changes, require confirmed authoritative order.
   Millisecond gaps alone cannot show a missed event. On uncertainty hold
   access and reconcile before applying; never skip an unseen suspension.
   Update conditionally only where `last_applied_rev < incoming.rev`.
   Commit state, revision, receipt, audit and durable work together or roll
   everything back. Acknowledge only after commit. Workers recheck current
   revision, access and writer generation before each effect.
4. On timeouts, `429` or `5xx`, retry with bounded exponential backoff and
   jitter, identical body and IDs, and freshly signed headers. Honor
   `Retry-After`; escalate exhausted retries for audited replay. Stop on
   malformed requests (`400`), failed authentication (`401`), unauthorized
   sender/target (`403`), conflicts (`409`) or invalid/unsupported contracts
   (`422`). Use stable redacted codes. Distinguish an applied result from
   a replay or stale no-op; never use an old result to restore access.

## Expense and approval experience

**FF-10 — Port the work surface.** The host must retain FinaFlow branding,
navigation, business and branch context at `https://fina.africa/flow`.
Reserve the exact `/flow` segment and descendants, assets and callbacks
without capturing marketing, store or API routes. Require authenticated
deep links with the same access checks as in-app navigation. Verify origin,
cookie, cache and service worker isolation before sharing an origin.

- Start from [Expenses](../../../src/pages/Expenses.tsx): keep the Expenses
  and Categories views, branch and period filters, totals, detail, print
  and export. Add a scoped approval inbox with pending count, submission
  date, submitter, amount, branch, receipt preview and decision history.
  Empty, loading, denied, suspended and failed states must be distinct.
- Preserve entry by amount or itemized bill, category and account mapping,
  supplier and bill selection, payment method, reference, reimbursements,
  fixed assets and receipt capture. Keep the outstanding-bill safeguard
  and authorized branch or business account selection. Show failed uploads
  with retry; a retry must not duplicate an expense.
- Enforce `expenses:view` for the register, items and receipts;
  `expenses:create` for entry, eligible edits and adding receipts;
  `expenses:manage` for reversal, eligible deletion and attachment removal;
  `expense_categories:manage` for category maintenance. A create-only user
  cannot browse the register. Preserve any `expenses:view_own` restriction.
  Validate every referenced row, including each line category and the
  reimbursement recipient, in the selected business and allowed locations.
  Apply equivalent checks to exports, counts, previews and direct requests.

**FF-11 — Approval is a proposed host capability.** The current
[expense router](../../../api/expenses-router.ts) can post on creation;
`expenses` has no approval state. Preserve direct entry where policy permits.
Never infer approval from a posting, payroll advance or billing recovery.

| Proposed transition when approval is required | Guard and effect |
| --- | --- |
| Draft → submitted | Maker with create access submits a versioned snapshot of amount, lines, evidence, branch, account, payee and policy. No ledger, payment, reimbursement, stock or integration effect. |
| Submitted → returned or rejected | A separately authorized reviewer in scope records a reason. Return allows correction and resubmission as a new version; rejection closes the request. Preserve all decisions. |
| Submitted → approved | Require view and an explicit local approval permission, current assignment and threshold. Deny self-approval, including by a second login for the same principal. Lock and compare the submitted version; concurrent decisions cannot both win. |
| Approved → posted | Revalidate policy, grant, account, branch, balance rules and unchanged evidence. Atomically record one expense and its financial effects under a unique request/version key. A failed posting remains recoverable without a second approval or partial posting. |
| Posted → reversed | Require manage access and a reason. Compensate once, retain original, operator and time. Never delete a live posting or edit financial history to correct it. |

Any material change before posting invalidates approval and requires a new
submission. Store each decision with actor, target, version, policy, time
and reason. Deny a missing reviewer or policy instead of silently enabling
direct entry. Test keyboard-only and mobile operation, visible focus, named
controls, screen-reader status updates and recovery after a stale decision.

## Migration and continuity

**FF-12 — Inventory and dry run.** Follow the
[migration safeguards](../../database-migrations.md). Use additive schema,
verified backups and a restore drill. Inventory the exact source version,
businesses, integrations, scheduled writers and dependencies. Start with
a read-only snapshot and change watermark; make a per-business manifest
with counts, hashes, constraints, exclusions and blocking conflicts. Dry
runs must produce no live changes, notifications, callbacks or charges.
Repeat in isolated staging with resumable batches keyed by source instance,
business, entity type and immutable ID; reruns produce the same mapping.
Never deduplicate by amount, name or display number.

| Source | Transfer and reconciliation |
| --- | --- |
| Principals, accounts, businesses and locations | Carry FF-04 bindings, roles, allocation limits, activity, holds, audit references, feature settings and branch counters. Verify every `expenses.locationId` through `locations.businessId`. Resolve nullable business IDs only from consistent evidence; quarantine conflicts, missing parents and unauthorized assignments. |
| `expenses`, `expense_items` and related rows | Preserve source IDs, `expenseNumber`, `refNo`, `expenseRef`, date, `enteredBy`, category, supplier, bill and payment links, M-Pesa reference, reimbursement, fixed asset and depreciation fields, timestamps, reversal and deletion markers. Preserve quantities at scale 3 and monetary values at scale 2. Advance location counters safely past imported numbers. Keep historical actors even if inactive. |
| Receipt files | Inventory `receiptImageUrl` and `attachments` with `recordType = "expense"` and matching `recordId`. Prove ownership through the parent. Decode `imageData` safely; preserve MIME type, caption and deletion state. Resolve only authorized storage references, never fetch arbitrary URLs. Validate type and size, scan and copy privately with restricted access. Match byte length and SHA-256 per file; quarantine missing or corrupt evidence. Reauthorize every preview and download. |
| Approvals and audit | Classify legacy records by actual posting evidence, with approval marked as unrecorded where absent. Preserve any independently verified in-flight requests, snapshots, history, actor mappings and versions; unresolved decisions block the handoff. Never auto-approve on import. |
| Books and reconciliation | Map accounts, categories, suppliers, bills, payments, ledger rows, linked journals and lines, fixed assets, statement and wallet matches. Preserve original, reversal, soft-deleted and unposted states. Retain external system IDs and the distinction between a synced journal and a locally originated expense. |

**FF-13 — Financial parity.** Use decimal.js and transactions. Resolve
`ledger_entries` through accounts and locations using the
[record matching rules](../../../api/lib/accounting-reversal.ts): bill,
payment and expense IDs can collide. Inspect `journalEntryId`,
`journal_entries` and `journal_lines` where present. Compare source and
destination by business, branch, currency, period, account and status:
record counts, opening balances, debit and credit totals, closing balances,
supplier paid and outstanding amounts, bill allocations, reimbursements
and reconciled items. Match each posting to its source and reversal. Never
repost a historical journal, pay a linked bill twice or invent a balancing
entry for missing evidence.

For example, a KES 120.00 cash expense against an opening KES 500.00
cash balance credits cash 120.00 and debits expense 120.00; cash closes
at 380.00. Reversing once restores 500.00 and leaves both sets of entries.
For a fixed asset check the asset debit instead. For a linked bill verify
its payment, remaining balance and one cash movement. Reconcile any
unposted or ambiguous historical case explicitly before cutover.

**FF-14 — Compatibility and one writer.** Inventory and regression-test
the [existing authentication and scopes](../../authentication.md),
`/api/v1` including `expenses:read`, [instance control](../../instance-api.md),
`/api/connect/*` pairing, `integrationFinabill.*`, [MCP](../../mcp.md),
the [webhooks](../../webhooks.md) and legacy redirects. Keep `fna_` tenant
keys, `fic_` controller scopes and `X-Fina-Signature` separate. Preserve
request/response contracts, pagination, IDs, webhook signatures, delivery
history and retry semantics. Keep account-wide holds independent. Block
competing plan or resume writes for migrated scope. Never forward a legacy
credential to another origin.

Fence the old UI, APIs, billing controls, imports, cron, callbacks, queue
consumers and integration retries with one durable writer generation per
business and migrated domain. Check it inside writes and before external
effects. Unmigrated domains retain their existing owner behind explicit
interfaces; block a split that cannot preserve atomic financial operations.
Drain or quarantine uncertain jobs and record the last accepted sequence.
Transfer event receipts, revision floors, suspension records, idempotency
keys and outbox checkpoints with the final data delta. Keep `expense.created`,
bill, journal, supplier, category and daily-sales sync from echoing back or
duplicating an effect. Reject stale writers even after restart. Only release
the host writer after the old writer is fenced and parity is proven.
Keep approved legacy deep links and scoped compatibility reads until a
separately approved retirement; never redirect a mutation blindly.

## Phased tasks and acceptance

Each row depends on the preceding row. These are deferred acceptance tests,
not execution tasks or evidence of deployed behavior. Use synthetic fixtures
and preserve redacted results for independent review.

| Phase and owner | Required work and exit test |
| --- | --- |
| A · Product and security | **AC-01 (FF-01):** Close the two-product queue including marketing and D1–D5. Record the host boundary and exact contracts. A merchant installation cannot list, acquire or invoke private modules, even by direct manifest or API request. Changing a generic connector cannot change Genius ID discovery or trust. A valid merchant-issued token with matching email, subject, org and role still fails. |
| B · Identity and FinaFlow | **AC-02 (FF-02–06):** Switch one subject between two businesses with different branches and roles during an upload. Zero leaked rows, totals, files or writes. Deny a forged hint, wrong issuer or client, generic tenant connector, reused nonce, stale grant, disabled partner, demo, shopper and two different subjects in the shared consumer org. Exercise failed silent login, logout and unchanged legacy access. Verify phone-only handling under D1 and reject email-only linking. Admit an eligible FinaFlow-only member with a null handle and zero sibling quotas. A signed sibling-only revision change preserves access and the module floor; a future FinaFlow grant stays blocked. Simulate timeout, escalation and successful reconciliation without a new module event. |
| C · Controller and receiver | **AC-03 (FF-07–09):** Verify the exact fixture at ±300 seconds; fail at ±301, changed bytes, duplicate headers or wrong key. Race identical deliveries and a crash after commit: one effect, `200` on replay. Changed payload with the same ID gives `409`. Wrong module and late credit give no grant. Verify one bundle revision and distinct event IDs for two affected products, with no event for a third unchanged product. Suspend at `1735550400125` before create at `1735550400123`; stale create, equal revision, older resume and a newer package change cannot reopen access. Reconcile binding and require a newer explicit resume. |
| D · Host and finance | **AC-04 (FF-10–11):** Demonstrate register, categories, receipts and approval journeys on phone and desktop. Deny cross-branch access, self-approval and bypass via direct API. Race two reviewers, edit evidence and retry a failed posting. Only the accepted version posts once; rejection posts nothing. |
| E · Migration and operations | **AC-05 (FF-12–14):** Repeat dry run, interruption and restore with ID collisions, missing receipt, held account and in-flight webhook. Bad cases block. Require zero unmatched rows or file hashes, zero unapproved permission changes, zero monetary variance and no duplicate delivery. Prove controller, integration, ledger and reversal parity with the legacy writer fenced. |
| F · Release owners | **AC-06 (FF-15):** Rehearse rollback before and after a host write. Demonstrate an old queue lease cannot post, a replay cannot reopen a hold, and every accepted write, receipt and decision survives. Require finance, security and operations sign-off before expansion. |

## Rollout and rollback

**FF-15 — Controlled release.** Default off. After independent acceptance,
use a read-only shadow comparison, then a small explicitly enrolled business
cohort. Freeze writes, drain, reconcile the final delta, transfer authority
and verify scoped reads and one controlled write. Expand only after an
agreed observation window with all parity checks passing.

Track signature failures, switch failures, grant lag, stale and duplicate
events, ordering conflicts, retry exhaustion, blocked jobs, approval backlog,
missing files, accounting variance and writer conflicts. Audit actor or
service, opaque target, correlation ID, revision, decision, writer generation
and time. Restrict access and retention; omit raw tokens, payloads, keys,
contact details and receipt contents. Reconcile at cutover, daily and after
incidents. Immediately halt expansion on isolation failure, a duplicate
posting, missing evidence, conflicting writer or nonzero unexplained variance.

Before host writes, fence the target and restore the verified legacy route
and writer only after checking the watermark. After host writes, stop both
writers, snapshot changes, reverse-transfer all new records, approvals,
files, holds, receipts, revision floors and integration checkpoints, then
reconcile again before issuing a fresh legacy writer generation. If legacy
cannot represent a new state or enforce current restrictions, keep operations
closed and repair forward. Never restore over newer writes, drop audit
history, reset a revision or automatically restart old billing.
