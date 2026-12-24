# Code generation trial: rules fixed before anything ran

Question: can tests written from TestSnapper 1.1.11 recordings replay whole journeys in the real
Playwright and Selenium runners? This folder is a trial, not the feature. It never merges to master.

**Pass:** at least 4 of 5 whole journeys are green 3 times in a row, each run in a new clean Chrome,
in **both** Playwright TypeScript and Selenium Java. A journey counts only if it also goes red when
the expected value of its check is changed.

1. Recordings come from the built extension (master c19fe18) driven by real mouse and keyboard input
   in Chromium, exported with the product's own JSON export, with *Capture locators* on.
2. What 1.1.11 cannot record (checks, dialogs, new tabs, hovers, whether an address was typed, what kind of field a
   value went into) is
   noted by the recording script in `notes`. Locators in notes come from the product's own
   `LocatorChecker`, run on the element. Nobody types a locator by hand.
3. Tests are written by `translate/`, a small script holding the plan's rules, so no single test can
   be tuned. It always uses the step's first (highest confidence) locator. The one exception is a
   text check, which must skip locators that contain the text being checked.
4. `translate/` is developed against the **practice** recordings only. Its author does not see the
   five journeys.
5. The five generated tests are committed before their first run. After that run:
   - a changed test file fails that journey;
   - a changed shared helper restarts the count for all five;
   - the only values set from outside are secrets and the base address.
6. A site that blocks bots is swapped before the count starts, never after a failure.
7. No retries, no fixed sleeps in tests, one new browser profile per test.
8. Every run is kept, red ones included, in `RESULTS.md`.
9. Someone other than the author of `translate/` checks the results against these rules.
