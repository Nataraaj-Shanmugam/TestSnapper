// Made by the trial translator from the recording "Practice form".
// 17 recorded steps. Needs: TS_PIN, TS_CARD_NUMBER. BASE_URL_P1 replaces the recorded site.
package trial;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.openqa.selenium.By;

class P1Test extends BaseTest {
  private static final String BASE_URL = baseUrl("BASE_URL_P1", "http://localhost:4173");

  @Test
  @DisplayName("P1 Practice form")
  void journey() {
    // Start: open the recorded address
    open(BASE_URL + "/practice");
    // Step 1: Navigate to http://localhost:4173/practice (opened above)
    // Step 2: Type "Asha Rao" in Full name
    fill(Target.of(By.name("full")), "Asha Rao");
    // Step 3: Type "(secret)" in PIN
    fill(Target.of(By.name("pin")), secret("TS_PIN"));
    // Step 4: Select "Canada" from Country India Canada
    selectByText(Target.of(By.name("country")), "Canada");
    // Step 5: Select "Pro"
    setChecked(Target.of(By.cssSelector("#f label:nth-of-type(5) > input")), true);
    // Step 6: Check "Newsletter"
    setChecked(Target.of(By.name("news")), true);
    // Step 7: Click "Save"
    click(Target.of(By.xpath("//button[normalize-space(.)=\"Save\"]")));
    // After step 7: the text is "Saved Asha Rao"
    expectText(Target.of(By.id("out")), "Saved Asha Rao");
    // Step 8: Click "Delete"
    click(Target.of(By.xpath("//button[normalize-space(.)=\"Delete\"]")));
    acceptDialog("Delete it?");
    // Step 9: Click "Pick"
    click(Target.of(By.xpath("//div[h3[normalize-space(.)=\"Beta\"]]//button[normalize-space(.)=\"Pick\"]")));
    // After step 9: the text is "Picked Beta"
    expectText(Target.of(By.id("dlg")), "Picked Beta");
    // Step 10: Type "(secret)" in Card number
    fill(Target.of(By.name("cardnumber")).inFrames(By.cssSelector("iframe[title=\"Card\"]")), secret("TS_CARD_NUMBER"));
    // Step 11: Click "Add one"
    click(Target.of(By.cssSelector("button.up")).inShadowOf(By.cssSelector("x-counter")));
    // After step 11: the text is "1"
    expectText(Target.of(By.cssSelector("#n")).inShadowOf(By.cssSelector("x-counter")), "1");
    // After step 11: hover
    hover(Target.of(By.xpath("//span[normalize-space(.)=\"Tools\"]")));
    // Step 12: Click "Export list"
    click(Target.of(By.linkText("Export list")));
    // Step 13: Navigate to http://localhost:4173/practice#export
    expectAddress("/practice", BASE_URL);
    // Step 14: Click "Help in a new tab"
    opensTab(() -> {
      click(Target.of(By.linkText("Help in a new tab")));
    });
    // After step 14: the text is "Practice page"
    expectText(Target.of(By.xpath("/html/body/h1")), "Practice page");
    // After step 14: close the new tab
    closeOpenedTab();
    // Step 15: Click "Second page"
    click(Target.of(By.linkText("Second page")));
    // Step 16: Navigate to http://localhost:4173/practice/two
    expectAddress("/practice/two", BASE_URL);
    // After step 16: the address is http://localhost:4173/practice/two
    expectAddress(lastCheck("/practice/two", "-changed"), BASE_URL);
    // After step 16: open http://localhost:4173/practice
    open(BASE_URL + "/practice");
    // Step 17: Navigate to http://localhost:4173/practice (opened above)
    // After step 17: "Practice page" is visible
    expectVisible(Target.of(By.xpath("//h1[normalize-space(.)=\"Practice page\"]")));
  }
}
