package trial;

import org.openqa.selenium.By;

/** An element, with the frames and shadow hosts on the way to it. */
final class Target {
  final By by;
  final By[] frames;
  final By[] shadowHosts;

  private Target(By by, By[] frames, By[] shadowHosts) {
    this.by = by;
    this.frames = frames;
    this.shadowHosts = shadowHosts;
  }

  static Target of(By by) { return new Target(by, new By[0], new By[0]); }
  Target inFrames(By... path) { return new Target(by, path, shadowHosts); }
  Target inShadowOf(By... hosts) { return new Target(by, frames, hosts); }
  @Override public String toString() { return by.toString(); }
}
