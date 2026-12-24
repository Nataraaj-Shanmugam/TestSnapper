// Made by the trial translator from the recording "Dropdown, dialog, tab and hover".
// 12 recorded steps. Needs: no secrets. BASE_URL_J4 replaces the recorded site.
package trial;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.openqa.selenium.By;

class J4Test extends BaseTest {
  private static final String BASE_URL = baseUrl("BASE_URL_J4", "https://the-internet.herokuapp.com");

  @Test
  @DisplayName("J4 Dropdown, dialog, tab and hover")
  void journey() {
    // Start: open the recorded address
    open(BASE_URL + "/");
    // Step 1: Navigate to https://the-internet.herokuapp.com/ (opened above)
    // Step 2: Click "Dropdown"
    click(Target.of(By.linkText("Dropdown")));
    // Step 3: Navigate to https://the-internet.herokuapp.com/dropdown
    expectAddress("/dropdown", BASE_URL);
    // Step 4: Select "Option 1" from Dropdown (replaced by step 5)
    // Step 5: Select "Option 2" from Dropdown
    selectByText(Target.of(By.id("dropdown")), "Option 2");
    // After step 5: the value is "Option 2"
    expectValue(Target.of(By.id("dropdown")), "Option 2");
    // After step 5: open https://the-internet.herokuapp.com/javascript_alerts
    open(BASE_URL + "/javascript_alerts");
    // Step 6: Navigate to https://the-internet.herokuapp.com/javascript_alerts (opened above)
    // Step 7: Click "Click for JS Confirm"
    click(Target.of(By.xpath("//button[normalize-space(.)=\"Click for JS Confirm\"]")));
    acceptDialog("I am a JS Confirm");
    // After step 7: the text is "You clicked: Ok"
    expectText(Target.of(By.id("result")), "You clicked: Ok");
    // After step 7: open https://the-internet.herokuapp.com/windows
    open(BASE_URL + "/windows");
    // Step 8: Navigate to https://the-internet.herokuapp.com/windows (opened above)
    // Step 9: Click "Click Here"
    opensTab(() -> {
      click(Target.of(By.linkText("Click Here")));
    });
    // After step 9: the text is "New Window"
    expectText(Target.of(By.xpath("/html/body/div/h3")), "New Window");
    // After step 9: close the new tab
    closeOpenedTab();
    // After step 9: open https://the-internet.herokuapp.com/hovers
    open(BASE_URL + "/hovers");
    // Step 10: Navigate to https://the-internet.herokuapp.com/hovers (opened above)
    // After step 10: hover
    hover(Target.of(By.cssSelector("#content div > div:nth-of-type(2) > img")));
    // Step 11: Click "View profile"
    click(Target.of(By.cssSelector("a[href=\"/users/2\"]")));
    // Step 12: Navigate to https://the-internet.herokuapp.com/users/2
    expectAddress("/users/2", BASE_URL);
    // After step 12: the address is https://the-internet.herokuapp.com/users/2
    expectAddress(lastCheck("/users/2", "-changed"), BASE_URL);
  }
}
