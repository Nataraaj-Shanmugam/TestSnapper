# Results, every run kept

Freeze commit: 1444fa5 (tests and helpers of the five journeys, before their first run).

## Attempt 1: Actions run 51474640325, commit 1444fa5, Chrome 158, Playwright 1.66.1, Selenium 4.55.0

| Journey | Playwright 1/2/3 | Selenium 1/2/3 | Why red |
|---|---|---|---|
| J1 shop | red red red | red red red | The workflow passed a wrong TS_CARD_NUMBER (a placeholder with no digits), so the shop kept "Place order" disabled |
| J2 Wikipedia | red red red | red red red | Real failure: the saved locator describes the search box after Wikipedia's script changed it on focus; a fresh page has no such element |
| J3 GitHub | green x3 | green x3 | |
| J4 the-internet | green x3 | green x3 | |
| J5 Polymer shop | green x3 | green x3 | |

Change after attempt 1: the TS_CARD_NUMBER value in the workflow only (a secret, rule 5). No test,
helper or translator file changed.
