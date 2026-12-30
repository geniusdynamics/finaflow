# FinaFlow design specifications

| Design | Status |
| --- | --- |
| [Debt origination and accounting](2026-06-02-debt-origination-and-accounting-design.md) | Approved in the design; verify any remaining work before advancing the queue. |
| [Genius ID, provisioning and the FinaFlow handoff](2026-12-30-genius-unification-design.md) | **Deferred, last in queue.** Documentation only. No implementation or rollout approved. |

## Queue gate

Finish **all specifications already open on 2026-12-30 in both FinaFlow and
FinaBill, including marketing**, before starting unification. A merged design,
an empty pull request list or a deployed page alone cannot close this gate.
Both product owners must record the completed scope, verification evidence and
remaining release dependencies for each item, then explicitly authorize the
next phase. An unknown status keeps the gate closed.

Reconcile these sources with the live queues before scheduling:

- FinaFlow: the design above, [statement provider follow-up](../../statements/implementation-plan.md)
  (P5), [FinaScore](../../../.trae/specs/fina-score-engine/tasks.md),
  [FinaBill platform](../../../.trae/specs/finabill-platform/tasks.md) and
  [subscription management](../../../.trae/specs/subscription-management/tasks.md).
  Older checklists can lag implementation; verify against the
  [workflow log](../../../WORKFLOW-LOG.md) and shipped behavior.
- FinaBill: obtain confirmation from the host owner covering the entire
  open specification queue, including work outside the public repository.
  Verify **marketing** separately, including pages, host and redirect cutover
  and externally tracked marketing commitments. Require completion evidence
  even if the work has no local issue or public branch.

This index records dependencies only. The [handoff gates](2026-12-30-genius-unification-design.md#decisions-required-before-implementation)
also apply. No existing plan or task changes status here.
