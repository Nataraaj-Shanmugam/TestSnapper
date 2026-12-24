// Made by the trial translator from the recording "Wikipedia article search".
// 11 recorded steps. Needs: no secrets. BASE_URL_J2 replaces the recorded site.
package trial;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.openqa.selenium.By;
import org.openqa.selenium.Keys;

class J2Test extends BaseTest {
  private static final String BASE_URL = baseUrl("BASE_URL_J2", "https://en.wikipedia.org");

  @Test
  @DisplayName("J2 Wikipedia article search")
  void journey() {
    // Start: open the recorded address
    open(BASE_URL + "/wiki/Main_Page");
    // Step 1: Navigate to https://en.wikipedia.org/wiki/Main_Page (opened above)
    // Step 2: Type "Acceptance testing" in Search Wikipedia
    fill(Target.of(By.cssSelector("input[role=\"combobox\"][title=\"Search Wikipedia [alt-f]\"]")), "Acceptance testing");
    // Step 3: Press Enter in Search Wikipedia
    press(Target.of(By.cssSelector("input[role=\"combobox\"][title=\"Search Wikipedia [alt-f]\"]")), Keys.ENTER);
    // Step 4: Navigate to https://en.wikipedia.org/wiki/Acceptance_testing
    expectAddress("/wiki/Acceptance_testing", BASE_URL);
    // After step 4: the text is "Acceptance testing"
    expectText(Target.of(By.id("firstHeading")), "Acceptance testing");
    // Step 5: Click "subdisciplines"
    click(Target.of(By.id("mwEg")));
    // Step 6: Navigate to https://en.wikipedia.org/wiki/Fields_of_engineering (replaced by step 7)
    // Step 7: Navigate to https://en.wikipedia.org/wiki/List_of_engineering_branches
    expectAddress("/wiki/List_of_engineering_branches", BASE_URL);
    // After step 7: the text is "List of engineering branches"
    expectText(Target.of(By.id("firstHeading")), "List of engineering branches");
    // Step 8: Click "Talk"
    click(Target.of(By.linkText("Talk")));
    // Step 9: Navigate to https://en.wikipedia.org/wiki/Talk:List_of_engineering_branches
    expectAddress("/wiki/Talk:List_of_engineering_branches", BASE_URL);
    // Step 10: Click "View history"
    click(Target.of(By.cssSelector("#ca-history a")));
    // Step 11: Navigate to https://en.wikipedia.org/w/index.php?title=Talk:List_of_engineering_branches&action=history
    expectAddress("/w/index.php", BASE_URL);
    // After step 11: the text is "Talk:List of engineering branches: Revision history"
    expectText(Target.of(By.id("firstHeading")), lastCheck("Talk:List of engineering branches: Revision history"));
  }
}
