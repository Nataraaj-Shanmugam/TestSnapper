// Made by the trial translator from the recording "Shop order with a new card".
// 21 recorded steps. Needs: TS_EMAIL, TS_PASSWORD, TS_CARD_NUMBER. BASE_URL_J1 replaces the recorded site.
package trial;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.openqa.selenium.By;

class J1Test extends BaseTest {
  private static final String BASE_URL = baseUrl("BASE_URL_J1", "http://localhost:4173");

  @Test
  @DisplayName("J1 Shop order with a new card")
  void journey() {
    // Start: open the recorded address
    open(BASE_URL + "/");
    // Step 1: Navigate to http://localhost:4173/ (opened above)
    // Step 2: Click "Sign in"
    click(Target.of(By.linkText("Sign in")));
    // Step 3: Navigate to http://localhost:4173/login
    expectAddress("/login", BASE_URL);
    // Step 4: Type "(secret)" in Email
    fill(Target.of(By.name("email")), secret("TS_EMAIL"));
    // Step 5: Type "(secret)" in Password
    fill(Target.of(By.name("password")), secret("TS_PASSWORD"));
    // Step 6: Click "Sign in"
    click(Target.of(By.xpath("//button[normalize-space(.)=\"Sign in\"]")));
    // Step 7: Navigate to http://localhost:4173/
    expectAddress("/", BASE_URL);
    // After step 7: hover
    hover(Target.of(By.xpath("//button[normalize-space(.)=\"Shop\"]")));
    // Step 8: Click "Jackets"
    click(Target.of(By.linkText("Jackets")));
    // Step 9: Navigate to http://localhost:4173/c/jackets
    expectAddress("/c/jackets", BASE_URL);
    // Step 10: Click "Add to cart"
    click(Target.of(By.xpath("//article[h3[normalize-space(.)=\"Down jacket\"]]//button[normalize-space(.)=\"Add to cart\"]")));
    // Step 11: Click "Cart"
    click(Target.of(By.linkText("Cart")));
    // Step 12: Navigate to http://localhost:4173/cart
    expectAddress("/cart", BASE_URL);
    // Step 13: Select "2" from Quantity 1 2 3
    selectByText(Target.of(By.name("qty-down-jacket")), "2");
    // After step 13: the text is "₹15,998.00"
    expectText(Target.of(By.cssSelector("[data-testid=\"cart-total\"]")), "₹15,998.00");
    // Step 14: Click "Continue to payment"
    click(Target.of(By.id("go")));
    // Step 15: Navigate to http://localhost:4173/checkout
    expectAddress("/checkout", BASE_URL);
    // Step 16: Type "Leave it with the guard" in Delivery note
    fill(Target.of(By.name("note")), "Leave it with the guard");
    // Step 17: Check "Wrap it as a gift"
    setChecked(Target.of(By.name("gift")), true);
    // Step 18: Type "(secret)" in Card number
    fill(Target.of(By.name("cardnumber")).inFrames(By.cssSelector("iframe[title=\"Card details\"]")), secret("TS_CARD_NUMBER"));
    // Step 19: Click "Place order"
    click(Target.of(By.id("place")));
    acceptDialog("Place this order?");
    // Step 20: Navigate to http://localhost:4173/order/R3800365
    expectAddress("/order/*", BASE_URL);
    // After step 20: the text is "₹15,998.00"
    expectText(Target.of(By.cssSelector("[data-testid=\"order-total\"]")), "₹15,998.00");
    // Step 21: Click "Open invoice"
    opensTab(() -> {
      click(Target.of(By.linkText("Open invoice")));
    });
    // After step 21: the text is "Tax invoice"
    expectText(Target.of(By.xpath("/html/body/main/h1")), lastCheck("Tax invoice"));
    // After step 21: close the new tab
    closeOpenedTab();
  }
}
