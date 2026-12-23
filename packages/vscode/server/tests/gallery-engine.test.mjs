import assert from "node:assert/strict";
import test from "node:test";

import { engineCovers } from "../gallery/engine.js";

const RUNTIME = "1.151.0";

test("a caret range covers the runtime it names and the versions above it", () => {
  assert.equal(engineCovers("^1.106.0", RUNTIME), true);
  assert.equal(engineCovers("^1.151.0", RUNTIME), true);
  assert.equal(engineCovers("^1.152.0", RUNTIME), false);
  assert.equal(engineCovers("^2.0.0", RUNTIME), false);
  assert.equal(engineCovers("^0.5.0", "0.6.0"), false);
  assert.equal(engineCovers("^0.5.0", "0.5.9"), true);
});

test("tilde, comparison, partial and hyphen ranges read the way a manifest means them", () => {
  assert.equal(engineCovers("~1.150.0", RUNTIME), false);
  assert.equal(engineCovers("~1.151.0", RUNTIME), true);
  assert.equal(engineCovers("~1.151", RUNTIME), true);
  assert.equal(engineCovers(">=1.100.0", RUNTIME), true);
  assert.equal(engineCovers(">=1.152.0", RUNTIME), false);
  assert.equal(engineCovers(">1.151.0", RUNTIME), false);
  assert.equal(engineCovers("<=1.151.0", RUNTIME), true);
  assert.equal(engineCovers("<1.151.0", RUNTIME), false);
  assert.equal(engineCovers("1.151.0", RUNTIME), true);
  assert.equal(engineCovers("1.151.1", RUNTIME), false);
  assert.equal(engineCovers("1.151", RUNTIME), true);
  assert.equal(engineCovers("1.151.x", RUNTIME), true);
  assert.equal(engineCovers("1.x", RUNTIME), true);
  assert.equal(engineCovers("2.x", RUNTIME), false);
  assert.equal(engineCovers("*", RUNTIME), true);
  assert.equal(engineCovers("1.100.0 - 1.160.0", RUNTIME), true);
  assert.equal(engineCovers("1.100.0 - 1.120.0", RUNTIME), false);
  assert.equal(engineCovers("^1.100.0 || ^2.0.0", RUNTIME), true);
  assert.equal(engineCovers(">=1.100.0 <1.120.0", RUNTIME), false);
});

test("a range or a version this cannot read is unknown, not a verdict", () => {
  assert.equal(engineCovers("next", RUNTIME), null);
  assert.equal(engineCovers("^1.2.3.4", RUNTIME), null);
  assert.equal(engineCovers("1.2.x.4", RUNTIME), null);
  assert.equal(engineCovers("", RUNTIME), null);
  assert.equal(engineCovers("^1.0.0", "not-a-version"), null);
  assert.equal(engineCovers(undefined, RUNTIME), null);
  assert.equal(engineCovers("^1.0.0", undefined), null);
  assert.equal(engineCovers(42, RUNTIME), null);
});
