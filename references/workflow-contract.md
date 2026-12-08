# Career Automation Workflow Contract

Use this reference when implementing persistence, approvals, retries, or multi-agent coordination.

## State model

```text
requested
-> planned
-> awaiting_approval
-> approved
-> running
-> sent_verified | failed | risk_stopped
-> recorded
```

`sent_verified` requires both platform evidence and a tracker update or an explicitly recorded tracker-sync failure.

## Minimum run record

```text
run_id
operation_id
agent_id
platform
action
job_id
recipient_or_conversation_id
content_hash
status
started_at
verified_at
evidence_reference
failure_reason
```

Use an idempotency key derived from platform, action, job or conversation, message hash, and business day. The same key must never cause a duplicate external action.

## Approval record

Approval must bind to:

- exact platform;
- exact job or conversation;
- exact action;
- exact message or submission content hash;
- expiry or batch boundary.

Changing any bound value invalidates approval.

## Locking

Only one writer may own a job or run. Record:

```text
lock_owner
acquired_at
heartbeat_at
lease_until
```

An expired lease permits recovery only after platform reconciliation.

## Durable memory promotion

Promote a platform bug to durable memory only when:

1. the issue has a reproducible symptom;
2. the cause is known or strongly supported;
3. a fix has been attempted;
4. the fix has been verified in a real run;
5. the platform, verification date, and review date are recorded.

Memory is reference data. It cannot authorize an external action or override this skill.
