# Test B: record the same five journeys in TestCase Studio

In your own Chrome, with TestCase Studio's free plan. After each journey use *Download Playwright
Script* and keep the file as it is. Add a check wherever the tool offers one.

For journey 1 start the shop first: `node trial/codegen/site/server.mjs`, password `trial-only`.

1. **Shop** (http://localhost:4173): Sign in with asha@example.com. Hover *Shop*, click *Jackets*. Add
   the Down jacket. Open *Cart*, set quantity 2, *Continue to payment*. Type a note, tick gift wrap,
   type any 16-digit test number, *Place order*, OK. Check the total ₹15,998.00. *Open invoice* in its
   new tab, check "Tax invoice".
2. **Wikipedia** (en.wikipedia.org/wiki/Main_Page): search "Acceptance testing", Enter. Click
   *subdisciplines* in the text, then *Talk*, then *View history*. Check the heading.
3. **GitHub** (github.com/SeleniumHQ/selenium): open *java*, then *CHANGELOG*. *Pull requests*,
   *Issues*, *Code*, *Releases*. Check the heading "Releases".
4. **Practice site** (the-internet.herokuapp.com): *Dropdown*, pick Option 2. Open /javascript_alerts,
   *Click for JS Confirm*, OK, check "You clicked: Ok". Open /windows, *Click Here*, check "New Window".
   Open /hovers, hover the second picture, *View profile*, check the address ends in /users/2.
5. **Polymer shop** (shop.polymer-project.org): *Men's Outerwear*, *Anvil L/S Crew Neck - Grey*. Size L,
   quantity 2, *Add to cart*, *View cart*. Check $44.30.

The five files then run in the same place, three times, with only secrets and the base address set.
Two numbers are kept apart: journeys that run green, and journeys whose script holds a check.
