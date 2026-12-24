// Made by the trial translator from the recording "GitHub repository browsing".
// 13 recorded steps. Needs: no secrets. BASE_URL_J3 replaces the recorded site.
package trial;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.openqa.selenium.By;

class J3Test extends BaseTest {
  private static final String BASE_URL = baseUrl("BASE_URL_J3", "https://github.com");

  @Test
  @DisplayName("J3 GitHub repository browsing")
  void journey() {
    // Start: open the recorded address
    open(BASE_URL + "/SeleniumHQ/selenium");
    // Step 1: Navigate to https://github.com/SeleniumHQ/selenium (opened above)
    // Step 2: Click "java, (Directory)"
    click(Target.of(By.xpath("/html/body/div[1]/div[5]/div/main/turbo-frame/div/react-app/div/div[2]/div[1]/div/div/div/div/div/div/div/div/div[1]/div/div/div[3]/div[1]/div[3]/table/tbody/tr[9]/td[2]/div/div/div/div/a")));
    // Step 3: Navigate to https://github.com/SeleniumHQ/selenium/tree/trunk/java
    expectAddress("/SeleniumHQ/selenium/tree/trunk/java", BASE_URL);
    // Step 4: Click "CHANGELOG, (File)"
    click(Target.of(By.xpath("/html/body/div[1]/div[5]/div/main/turbo-frame/div/react-app/div/div[2]/div[1]/div[2]/div/div[2]/div/div/div[2]/div[4]/div[1]/div[2]/table/tbody/tr[8]/td[2]/div/div/div/div/a")));
    // Step 5: Navigate to https://github.com/SeleniumHQ/selenium/blob/trunk/java/CHANGELOG
    expectAddress("/SeleniumHQ/selenium/blob/trunk/java/CHANGELOG", BASE_URL);
    // After step 5: the address is https://github.com/SeleniumHQ/selenium/blob/trunk/java/CHANGELOG
    expectAddress("/SeleniumHQ/selenium/blob/trunk/java/CHANGELOG", BASE_URL);
    // Step 6: Click "Pull requests 83 (83)"
    click(Target.of(By.cssSelector("a[href=\"/SeleniumHQ/selenium/pulls\"]")));
    // Step 7: Navigate to https://github.com/SeleniumHQ/selenium/pulls
    expectAddress("/SeleniumHQ/selenium/pulls", BASE_URL);
    // Step 8: Click "Issues 113 (113)"
    click(Target.of(By.cssSelector("a[href=\"/SeleniumHQ/selenium/issues\"]")));
    // Step 9: Navigate to https://github.com/SeleniumHQ/selenium/issues
    expectAddress("/SeleniumHQ/selenium/issues", BASE_URL);
    // Step 10: Click "Code"
    click(Target.of(By.linkText("Code")));
    // Step 11: Navigate to https://github.com/SeleniumHQ/selenium
    expectAddress("/SeleniumHQ/selenium", BASE_URL);
    // Step 12: Click "Releases"
    click(Target.of(By.linkText("Releases")));
    // Step 13: Navigate to https://github.com/SeleniumHQ/selenium/releases
    expectAddress("/SeleniumHQ/selenium/releases", BASE_URL);
    // After step 13: the text is "Releases"
    expectText(Target.of(By.cssSelector("h1.prc-PageHeader-Title-p0Mgh")), lastCheck("Releases"));
  }
}
