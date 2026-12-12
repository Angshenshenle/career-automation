# Repository Instructions

Before changing behavior:

1. Read `SKILL.md`, `references/workflow-contract.md`, and the relevant source files.
2. Preserve approval, idempotency, single-tab execution, stop-on-risk, and independent verification invariants.
3. Never commit credentials, cookies, personal tracker identifiers, or real run evidence.
4. Add or update a test when changing deduplication, state transitions, approval, retry, or verification behavior.
5. Do not claim completion when only a script return value was observed.
6. Keep customer onboarding BOSS-only until the complete flow has been validated end to end.
7. Never commit `private/`, resumes, extracted resume text, facts, or local ledger data.
8. Customer installs use Agent Notion Connector mode; do not request Internal Integration tokens or internal Notion field keys.
