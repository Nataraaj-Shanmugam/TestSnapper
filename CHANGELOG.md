# Changelog

## 1.1.8 — 2026-09-26

**Added**
- Pass/Fail on each step, with the actual result. Totals appear on the review page and in every export.
- Report details (test case ID, build, environment, ticket) in every export header.
- *Copy steps*: a numbered list ready to paste into a ticket.
- Sensitive fields are blacked out in screenshots. *Hide an area* covers anything else.
- Escape, right-clicks, and drag and drop are recorded. Field names can be left for later.
- Optional masking of names and addresses.
- New popup and review page (light and dark). Includes session search, settings profiles,
  settings import/export and a storage breakdown.

**Changed**
- `webRequest` is optional. Chrome asks for it only when you turn on API call capture.
- The recorder is attached to pages only while a recording runs.
- Sessions that end unexpectedly are flagged instead of renamed.
- jsPDF 4.2.1 (was 2.5.1). CI runs the unit tests, the build and the end-to-end suite.

**Fixed**
- Text typed just before stopping was lost.
- Deliberate repeated clicks were dropped. Enter in a search box was recorded before its text.
- Screenshots weren't skipped while a card or password field inside an iframe had focus.
- Settings reset after the background worker restarted. A full storage dropped steps silently.
- Search, filters and table view could lose edits or reorder the wrong step.
- Buttons were named after nearby labels instead of their own text.
- PDF and Markdown repeated the page URL under every step. Documents now use the review page's
  sentences and show a URL only when the page changes.
- Restores the v1.1.6 performance refactor that the 1.1.7 store sync had reverted.

## 1.1.7
The version published on the Chrome Web Store before 1.1.8.

## 1.1.5 — 2026-03-21
- Internal refactor: storage split into smaller modules, shared theme and logging, JSDoc.

## 1.1.3 — 2026-02-08
- GZIP-compressed steps, light and dark themes, more redaction patterns.
- Backup and restore, undo and redo, search and filters on the review page.

## 1.1.2 — 2026-01-28
- UI refresh, floating-panel and prompt improvements, theme toggle.

## 1.1.0 — 2025-12-15
- Recovery after a browser restart, better selectors, CSV improvements, storage warnings.

## 1.0.0 — 2025-11-30
- First release: recording, screenshots, DOCX/PDF/JSON/CSV export, basic redaction.
