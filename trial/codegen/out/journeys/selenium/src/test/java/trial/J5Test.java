// Made by the trial translator from the recording "Polymer shop cart".
// 10 recorded steps. Needs: no secrets. BASE_URL_J5 replaces the recorded site.
package trial;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.openqa.selenium.By;

class J5Test extends BaseTest {
  private static final String BASE_URL = baseUrl("BASE_URL_J5", "https://shop.polymer-project.org");

  @Test
  @DisplayName("J5 Polymer shop cart")
  void journey() {
    // Start: open the recorded address
    open(BASE_URL + "/");
    // Step 1: Navigate to https://shop.polymer-project.org/ (opened above)
    // Step 2: Click "Men's Outerwear"
    click(Target.of(By.cssSelector("#tabContainer shop-tabs > shop-tab:nth-of-type(1) > a")).inShadowOf(By.cssSelector("shop-app")));
    // Step 3: Navigate to https://shop.polymer-project.org/list/mens_outerwear
    expectAddress("/list/mens_outerwear", BASE_URL);
    // Step 4: Click "Anvil L/S Crew Neck - Grey"
    click(Target.of(By.cssSelector("a[href=\"/detail/mens_outerwear/Anvil+L+S+Crew+Neck+-+Grey\"]")).inShadowOf(By.cssSelector("shop-app"), By.cssSelector("shop-list[name=\"list\"]")));
    // Step 5: Navigate to https://shop.polymer-project.org/detail/mens_outerwear/Anvil+L+S+Crew+Neck+-+Grey
    expectAddress("/detail/mens_outerwear/Anvil+L+S+Crew+Neck+-+Grey", BASE_URL);
    // After step 5: the text is "Anvil L/S Crew Neck - Grey"
    expectText(Target.of(By.cssSelector("#content div > h1")).inShadowOf(By.cssSelector("shop-app"), By.cssSelector("shop-detail[name=\"detail\"]")), "Anvil L/S Crew Neck - Grey");
    // Step 6: Type "L" in Size
    selectByText(Target.of(By.cssSelector("#sizeSelect")).inShadowOf(By.cssSelector("shop-app"), By.cssSelector("shop-detail[name=\"detail\"]")), "L");
    // Step 7: Type "2" in Quantity
    selectByText(Target.of(By.cssSelector("#quantitySelect")).inShadowOf(By.cssSelector("shop-app"), By.cssSelector("shop-detail[name=\"detail\"]")), "2");
    // Step 8: Click "Add this item to cart"
    click(Target.of(By.cssSelector("button[aria-label=\"Add this item to cart\"]")).inShadowOf(By.cssSelector("shop-app"), By.cssSelector("shop-detail[name=\"detail\"]")));
    // Step 9: Click "View Cart"
    click(Target.of(By.cssSelector("#viewCartAnchor")).inShadowOf(By.cssSelector("shop-app"), By.cssSelector("shop-cart-modal[role=\"dialog\"]")));
    // Step 10: Navigate to https://shop.polymer-project.org/cart
    expectAddress("/cart", BASE_URL);
    // After step 10: the text is "$44.30"
    expectText(Target.of(By.cssSelector("span.subtotal")).inShadowOf(By.cssSelector("shop-app"), By.cssSelector("shop-cart[name=\"cart\"]")), lastCheck("$44.30"));
  }
}
