package trial;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.extension.AfterTestExecutionCallback;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.openqa.selenium.Dimension;
import org.openqa.selenium.JavascriptExecutor;
import org.openqa.selenium.OutputType;
import org.openqa.selenium.TakesScreenshot;
import org.openqa.selenium.WebDriverException;
import org.openqa.selenium.chrome.ChromeDriver;
import org.openqa.selenium.chrome.ChromeOptions;

/** A new browser for every test. */
abstract class BaseTest extends Browser {
  /** Runs before stopBrowser, so the browser is still open. */
  @RegisterExtension
  final AfterTestExecutionCallback evidence = context -> {
    if (context.getExecutionException().isEmpty() || driver == null) return;
    Path file = Path.of("target", "failures", context.getRequiredTestClass().getSimpleName() + ".png");
    Files.createDirectories(file.getParent());
    try {
      Files.write(file, ((TakesScreenshot) driver).getScreenshotAs(OutputType.BYTES));
    } catch (WebDriverException e) {
      System.err.println("No screenshot: " + e.getMessage());
    }
  };

  /** HEADLESS=1, CHROME_BINARY and CHROME_ARGS (space separated) are for machines that need them. */
  @BeforeEach
  void startBrowser() {
    ChromeOptions options = new ChromeOptions();
    options.addArguments("--lang=en-US");
    options.setExperimentalOption("prefs", Map.of("intl.accept_languages", "en-US"));
    String headless = env("HEADLESS", "");
    if (headless.equals("1") || headless.equals("true")) options.addArguments("--headless=new");
    if (!env("CHROME_BINARY", "").isEmpty()) options.setBinary(env("CHROME_BINARY", ""));
    for (String argument : env("CHROME_ARGS", "").split(" ")) {
      if (!argument.isEmpty()) options.addArguments(argument);
    }
    driver = new ChromeDriver(options);
    driver.manage().timeouts().pageLoadTimeout(Duration.ofSeconds(60));
    setPageArea(1366, 900);
  }

  /** Sizes the window so the page area matches the recording. */
  private void setPageArea(int width, int height) {
    var js = (JavascriptExecutor) driver;
    long w = (Long) js.executeScript("return outerWidth - innerWidth");
    long h = (Long) js.executeScript("return outerHeight - innerHeight");
    driver.manage().window().setSize(new Dimension(width + (int) w, height + (int) h));
  }

  @AfterEach
  void stopBrowser() {
    if (driver != null) driver.quit();
  }

  static String env(String name, String otherwise) {
    String value = System.getenv(name);
    return value == null || value.isEmpty() ? otherwise : value;
  }

  /** The recorded site, unless the environment names another one. */
  static String baseUrl(String name, String recorded) {
    return env(name, recorded).replaceAll("/+$", "");
  }

  /** A secret from the environment. Fails if it is missing. */
  static String secret(String name) {
    String value = env(name, "");
    if (value.isEmpty()) throw new IllegalStateException("Set " + name + " before running this test.");
    return value;
  }

  /** A step the recording holds too little about. */
  static void needsYou(String what) {
    throw new IllegalStateException(what);
  }

  /** The test's last check. CHANGE_CHECK=1 makes it expect something else, so the test must fail there. */
  static String lastCheck(String expected, String change) {
    return "1".equals(System.getenv("CHANGE_CHECK")) ? expected + change : expected;
  }

  static String lastCheck(String expected) {
    return lastCheck(expected, " (changed)");
  }
}
