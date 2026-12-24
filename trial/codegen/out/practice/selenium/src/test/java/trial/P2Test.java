// Made by the trial translator from the recording "MDN docs".
// 5 recorded steps. Needs: no secrets. BASE_URL_P2 replaces the recorded site.
package trial;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.openqa.selenium.By;

class P2Test extends BaseTest {
  private static final String BASE_URL = baseUrl("BASE_URL_P2", "https://developer.mozilla.org");

  @Test
  @DisplayName("P2 MDN docs")
  void journey() {
    // Start: open the recorded address
    open(BASE_URL + "/en-US/docs/Web/HTML");
    // Step 1: Navigate to https://developer.mozilla.org/en-US/docs/Web/HTML (opened above)
    // Step 2: Click "HTML elements"
    click(Target.of(By.linkText("HTML elements")));
    // Step 3: Navigate to https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements
    expectAddress("/en-US/docs/Web/HTML/Reference/Elements", BASE_URL);
    // Step 4: Click "<input>"
    click(Target.of(By.xpath("/html/body/div[2]/div/main/div[2]/section[13]/figure/table/tbody/tr[5]/td[1]/a")));
    // Step 5: Navigate to https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/input
    expectAddress("/en-US/docs/Web/HTML/Reference/Elements/input", BASE_URL);
    // After step 5: the text is "<input> HTML input element"
    expectText(Target.of(By.cssSelector("#content div:nth-of-type(1) > h1")), lastCheck("<input> HTML input element"));
  }
}
