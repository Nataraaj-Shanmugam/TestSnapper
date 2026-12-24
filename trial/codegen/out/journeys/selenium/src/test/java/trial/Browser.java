package trial;

import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Set;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.openqa.selenium.Alert;
import org.openqa.selenium.By;
import org.openqa.selenium.ElementClickInterceptedException;
import org.openqa.selenium.InvalidElementStateException;
import org.openqa.selenium.JavascriptExecutor;
import org.openqa.selenium.Keys;
import org.openqa.selenium.NoSuchElementException;
import org.openqa.selenium.NotFoundException;
import org.openqa.selenium.SearchContext;
import org.openqa.selenium.StaleElementReferenceException;
import org.openqa.selenium.TimeoutException;
import org.openqa.selenium.WebDriver;
import org.openqa.selenium.WebDriverException;
import org.openqa.selenium.WebElement;
import org.openqa.selenium.interactions.Actions;
import org.openqa.selenium.interactions.MoveTargetOutOfBoundsException;
import org.openqa.selenium.support.ui.ExpectedConditions;
import org.openqa.selenium.support.ui.FluentWait;
import org.openqa.selenium.support.ui.Select;
import org.openqa.selenium.support.ui.WebDriverWait;

/** Actions and checks that wait. */
abstract class Browser {
  private static final Duration TIMEOUT = Duration.ofSeconds(10);
  private static final Duration NAVIGATION = Duration.ofSeconds(30);
  private static final String CENTRE = "arguments[0].scrollIntoView({block: 'center', inline: 'nearest', behavior: 'instant'})";
  private static final Set<String> PICKERS = Set.of("date", "time", "month", "week", "datetime-local", "color", "range");
  /** Sets a value as the browser's own pickers do, so page scripts that watch the field notice. */
  private static final String SET_VALUE = """
      const e = arguments[0];
      const proto = e.localName === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, arguments[1]);
      e.dispatchEvent(new Event('input', {bubbles: true, composed: true}));
      e.dispatchEvent(new Event('change', {bubbles: true}));
      """;

  protected WebDriver driver;
  private String firstTab;
  private String openedTab;

  // Actions

  void open(String url) { driver.get(url); }

  void click(Target t) {
    retry("click " + t, () -> clickOn(enabled(t)));
  }

  private void clickOn(WebElement e) {
    try {
      e.click();
    } catch (ElementClickInterceptedException covered) {
      script(CENTRE, e); // out from under a sticky bar, for the next try
      throw covered;
    }
  }

  void rightClick(Target t) {
    retry("right-click " + t, () -> new Actions(driver).contextClick(inView(enabled(t))).perform());
  }

  void hover(Target t) {
    retry("hover " + t, () -> new Actions(driver).moveToElement(inView(find(t))).perform());
  }

  void drag(Target t, Target drop) {
    retry("drag " + t + " to " + drop, () -> {
      WebElement from = inView(enabled(t));
      new Actions(driver).dragAndDrop(from, shown(find(drop))).perform();
    });
  }

  void fill(Target t, String text) {
    retry("fill " + t, () -> {
      WebElement field = shown(enabled(t));
      String type = String.valueOf(field.getDomProperty("type"));
      boolean beyondDriver = text.codePoints().anyMatch(c -> c > 0xFFFF); // ChromeDriver can't type these
      if (PICKERS.contains(type) || (beyondDriver && field.getDomProperty("value") != null)) {
        script(SET_VALUE, field, text);
        return;
      }
      if (!content(field).isEmpty()) field.clear();
      if (!content(field).isEmpty()) field.sendKeys(Keys.chord(Keys.CONTROL, "a"), Keys.DELETE);
      field.sendKeys(text);
    });
  }

  private static String content(WebElement field) {
    String value = field.getDomProperty("value");
    return value != null ? value : field.getText();
  }

  void selectByText(Target t, String text) {
    retry("select \"" + text + "\" from " + t, () -> new Select(enabled(t)).selectByVisibleText(text));
  }

  void setChecked(Target t, boolean on) {
    retry("set " + t + " to " + on, () -> {
      WebElement box = enabled(t);
      if (box.isSelected() != on) clickOn(box);
    });
  }

  void press(Target t, Keys key) {
    retry("press in " + t, () -> script("arguments[0].focus()", enabled(t)));
    press(key);
  }

  void press(Keys key) { new Actions(driver).sendKeys(key).perform(); }

  void submit(Target t) {
    retry("submit " + t, () -> find(t).submit());
  }

  // Dialogs and tabs

  void acceptDialog(String message) { answer(message, Alert::accept); }

  void dismissDialog(String message) { answer(message, Alert::dismiss); }

  private void answer(String message, java.util.function.Consumer<Alert> how) {
    Alert alert = new WebDriverWait(driver, TIMEOUT).until(ExpectedConditions.alertIsPresent());
    String actual = alert.getText();
    how.accept(alert);
    if (!message.equals(actual)) {
      throw new AssertionError("Dialog expected: <" + message + "> but was: <" + actual + ">");
    }
  }

  /** Does something that opens a new tab, and goes on in that tab. */
  void opensTab(Runnable action) {
    firstTab = driver.getWindowHandle();
    Set<String> before = driver.getWindowHandles();
    action.run();
    openedTab = new WebDriverWait(driver, Duration.ofSeconds(20)).withMessage("No new tab opened")
        .until(d -> d.getWindowHandles().stream().filter(h -> !before.contains(h)).findFirst().orElse(null));
    useOpenedTab();
  }

  void useOpenedTab() { driver.switchTo().window(openedTab); }

  void useFirstTab() { driver.switchTo().window(firstTab); }

  void closeOpenedTab() {
    useOpenedTab();
    driver.close();
    useFirstTab();
  }

  // Checks

  void expectVisible(Target t) {
    check(TIMEOUT, seen -> t + " should be visible but was " + seen,
        () -> find(t).isDisplayed() ? "visible" : "hidden", "visible"::equals);
  }

  void expectText(Target t, String expected) {
    String wanted = tidy(expected);
    check(TIMEOUT, seen -> "Text of " + t + " expected: <" + wanted + "> but was: <" + seen + ">", () -> {
      WebElement e = find(t);
      return e.isDisplayed() ? tidy(e.getText()) : "(hidden)";
    }, wanted::equals);
  }

  /** Spaces count as one; marks with no width, which WebDriver leaves out, don't count. */
  private static String tidy(String s) {
    return s.replaceAll("[\\u200B\\u200E\\u200F\\uFEFF]", "").replaceAll("(?U)\\s+", " ").strip();
  }

  /** A field's value or, for a dropdown, the text of the chosen option. */
  void expectValue(Target t, String expected) {
    check(TIMEOUT, seen -> "Value of " + t + " expected: <" + expected + "> but was: <" + seen + ">",
        () -> String.valueOf(script("const e = arguments[0];"
            + "return e.localName === 'select' ? (e.selectedOptions[0]?.text ?? '') : e.value", find(t))),
        expected::equals);
  }

  /** Waits until the page is at this address. */
  void expectAddress(String path, String origin) {
    Pattern pattern = at(path, origin);
    check(NAVIGATION, seen -> "Address should be " + path + " on " + origin + " but was " + seen,
        () -> decoded(driver.getCurrentUrl()), seen -> pattern.matcher(seen).matches());
  }

  /** This path on this site, any query. '*' stands for one changing part, such as an order number. */
  static Pattern at(String path, String origin) {
    int cut = path.indexOf('#');
    String page = cut < 0 ? path : path.substring(0, cut);
    String hash = cut < 0 ? "(?:#(?!/).*)?" : "#" + quoted(path.substring(cut + 1)) + "/?(?:\\?.*)?";
    return Pattern.compile(quoted(origin) + quoted(page) + "/?(?:\\?[^#]*)?" + hash);
  }

  private static String quoted(String path) {
    StringBuilder regex = new StringBuilder();
    String[] parts = decoded(path).replaceAll("/+$", "").split("\\*", -1);
    for (int i = 0; i < parts.length; i++) {
      if (i > 0) regex.append("[^/?#]+");
      regex.append(Pattern.quote(parts[i]));
    }
    return regex.toString();
  }

  /** Undoes percent-encoding, except where that would change the address's structure. */
  private static String decoded(String url) {
    return Pattern.compile("(?:%[0-9a-fA-F]{2})+").matcher(url).replaceAll(m -> {
      String plain = URLDecoder.decode(m.group(), StandardCharsets.UTF_8);
      if (plain.indexOf('\uFFFD') >= 0) return Matcher.quoteReplacement(m.group());
      return Matcher.quoteReplacement(Pattern.compile("[/?#%]").matcher(plain)
          .replaceAll(c -> URLEncoder.encode(c.group(), StandardCharsets.UTF_8)));
    });
  }

  // Finding

  private WebElement enabled(Target t) {
    WebElement e = find(t);
    if (!e.isEnabled() || "true".equals(e.getDomAttribute("aria-disabled"))) {
      throw new InvalidElementStateException(t + " is disabled");
    }
    return e;
  }

  private static WebElement shown(WebElement e) {
    if (!e.isDisplayed()) throw new InvalidElementStateException("The element is hidden");
    return e;
  }

  /** Mouse moves don't scroll by themselves. */
  private WebElement inView(WebElement e) {
    script("const r = arguments[0].getBoundingClientRect();"
        + "if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) " + CENTRE, shown(e));
    return e;
  }

  private Object script(String code, Object... arguments) {
    return ((JavascriptExecutor) driver).executeScript(code, arguments);
  }

  /** Walks from the top page through frames and shadow roots, every time. */
  private WebElement find(Target t) {
    try {
      driver.switchTo().defaultContent();
      for (By frame : t.frames) driver.switchTo().frame(only(driver, frame));
      SearchContext scope = driver;
      for (By host : t.shadowHosts) scope = only(scope, host).getShadowRoot();
      return only(scope, t.by);
    } catch (WebDriverException e) {
      // The page was being replaced while ChromeDriver looked: look again.
      if (String.valueOf(e.getMessage()).contains("aborted by navigation")) {
        throw new StaleElementReferenceException("The page was changing", e);
      }
      throw e;
    }
  }

  /** Never takes the first of several matches. */
  private static WebElement only(SearchContext scope, By by) {
    List<WebElement> found = scope.findElements(by);
    if (found.isEmpty()) throw new NoSuchElementException("Nothing matches " + by);
    if (found.size() > 1) throw new NotFoundException(found.size() + " elements match " + by);
    return found.get(0);
  }

  // Waiting

  /** Repeats the whole action while the element is missing, stale, covered or disabled. */
  private void retry(String what, Runnable action) {
    waiting(TIMEOUT).withMessage("Could not " + what).until(d -> {
      action.run();
      return true;
    });
  }

  private void check(Duration timeout, java.util.function.Function<String, String> message,
      Supplier<String> actual, java.util.function.Predicate<String> passes) {
    String[] seen = {"(not found)"};
    try {
      waiting(timeout).until(d -> {
        seen[0] = "(not found)";
        seen[0] = actual.get();
        return passes.test(seen[0]);
      });
    } catch (TimeoutException e) {
      throw new AssertionError(message.apply(seen[0]), e);
    }
  }

  private FluentWait<WebDriver> waiting(Duration timeout) {
    return new WebDriverWait(driver, timeout, Duration.ofMillis(100)).ignoreAll(List.of(
        StaleElementReferenceException.class, InvalidElementStateException.class, MoveTargetOutOfBoundsException.class));
  }
}
