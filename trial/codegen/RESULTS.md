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

## Attempt 2: Actions run 51475159820, same tests and helpers

| Journey | Playwright 1/2/3 | Selenium 1/2/3 |
|---|---|---|
| J1 shop | green green green | green green green |
| J2 Wikipedia | red red red | red red red |
| J3 GitHub | green green green | green green green |
| J4 the-internet | green green green | green green green |
| J5 Polymer shop | green green green | green green green |

**4 of 5 in both tools: test A passes, at exactly the bar.** J1 counts from this attempt.

## Changed checks: Actions run 51475563257

The last check of each journey expected a wrong value. J1, J3, J4 and J5 went red at that check in both
tools. J2 is red earlier, at its search box. Earlier checks in each journey were not changed one by one.

## Caveats, from a separate checker

- The 1.1.11 export alone would not pass. The recording script noted hovers, dialogs, new tabs, typed
  addresses, checks and field kinds, as the plan's features would. Hover and check locators came from
  the product's `LocatorChecker`; none was written by hand.
- "Field kind" was added to the rules after an early recording showed J5's dropdowns saved as typed
  text, before the freeze.
- Steps count page changes. Actions really made: J1 14, J2 5, J3 6, J4 6, J5 6.
- Only J3 is a real product, signed out. J1 is the trial's own shop, J4 a practice site, J5 a demo shop.
  Sign-in and iframe were proven on J1 only.
- Replayed within about 20 minutes of recording. J3 relies on row positions (`tr[9]`), so a new folder
  in that repository could break it.
- Playwright gave each test a clean context; tests of one run may share a Chrome process.

## Side experiment, not counted

HTML5 drag (P3): green 3 of 3 in both tools, run 51476047389. Selenium's own drag worked on this one page.

## Test B, TestCase Studio

Not tested. It needs its extension driven by hand in a real Chrome; a red result from a blind script
here could be the script's fault, not the rival's.
