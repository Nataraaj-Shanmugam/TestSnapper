// Made by the trial translator from the recording "HTML5 drag".
// 2 recorded steps. Needs: no secrets. BASE_URL_P3 replaces the recorded site.
package trial;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.openqa.selenium.By;

class P3Test extends BaseTest {
  private static final String BASE_URL = baseUrl("BASE_URL_P3", "http://localhost:4173");

  @Test
  @DisplayName("P3 HTML5 drag")
  void journey() {
    // Start: open the recorded address
    open(BASE_URL + "/practice");
    // Step 1: Navigate to http://localhost:4173/practice (opened above)
    // Step 2: Drag "Drag me" to "Drop here"
    drag(Target.of(By.id("src")), Target.of(By.id("dst")));
    // After step 2: the text is "Dropped here"
    expectText(Target.of(By.id("dst")), lastCheck("Dropped here"));
  }
}
