# TestSnapper — TODO

The single list of open work. Every item was re-checked against the code on branch `V1.1.8`
(2026-09-26); anything already fixed was left out. It replaces the earlier review reports
(`ALL_ISSUES.md`, `AUDIT_REPORT.md`, `audit-production-readiness.md`, `security-audit.md`,
`FINDINGS.md`, `FINDINGS-v1.1.7.md`), which are still in git history. The id in brackets is the
item's id in those reports.

When you pick something up, put its `T-` id in the commit message. When it's done, delete it here.

**Priority** — **P1** fix before the next store release · **P2** should fix · **P3** hygiene / polish

---

## P1 — Fix before the next release

_Nothing open._

---

## P2 — Should fix

_Nothing open._

---

## P3 — Hygiene and polish

_Nothing open._

---

## Enhancements

E-1 to E-7 are done. Left out on purpose, with the reason, so they are not re-proposed blindly:

- **Tab, scroll and hover capture** `[Q-1, rest of E-5]` — deliberately not recorded: every Tab
  press, scroll and hover would bury the meaningful steps. Worth revisiting only as an opt-in
  ("record keyboard navigation") if testers ask for it.
- **Covering sensitive text outside form fields** `[rest of E-4]` — screenshots cover form fields
  automatically and the review page can hide any area by hand; detecting PII in arbitrary page text
  (tables, messages) is not attempted.
