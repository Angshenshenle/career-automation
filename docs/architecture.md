# Architecture

## Responsibility split

| Plane | Responsibility |
|---|---|
| Skill | Defines the approved workflow, safeguards, and stop conditions |
| Controller code | Enforces locks, approval files, idempotency, and command boundaries |
| Browser runner | Performs one serial browser action and captures evidence |
| Notion control plane | Stores current intent, approvals, run summaries, failures, and links |
| Opportunity tracker | Remains the source of truth for current job state |
| Durable memory | Stores only reproduced and verified platform defects and fixes |

## Source-of-truth rules

- Current platform state wins over cached snapshots.
- The tracker owns current opportunity status.
- The controller owns approvals and execution locks.
- The Skill owns executable policy.
- Memory is historical reference and never authorizes an action.

## Planned repository boundaries

```text
src/
  notion/       tracker and index adapters
  browser/      browser session and verification adapters
  gates/        approval, deduplication, and eligibility rules
  workflow/     state transitions and orchestration
  reporting/    run summaries and evidence references
tests/
```

Only add a module when it owns a distinct responsibility used by the workflow.
