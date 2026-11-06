import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Fixture loaders for the frozen DSH headless captures (tests/fixtures/,
 * see the README there — engineVersion 0.2.1-rc.2). Contract v0 is validated
 * against these REAL bytes, never against hand-invented shapes.
 */
export const FIXTURES_DIR = join(import.meta.dirname, "..", "fixtures");

export const FIXTURE_NAMES = {
  successSimple: "dsh-success-simple.ndjson",
  successTools: "dsh-success-tools.ndjson",
  errorAuth: "dsh-error-auth.ndjson",
  errorMissingCredential: "dsh-error-missing-credential.ndjson",
} as const;

export type FixtureKey = keyof typeof FIXTURE_NAMES;

export const ALL_FIXTURE_KEYS = Object.keys(FIXTURE_NAMES) as FixtureKey[];

export function fixtureName(key: FixtureKey): string {
  return FIXTURE_NAMES[key];
}

/** Raw bytes exactly as committed (sidecar/byte-feed tests). */
export function fixtureBytes(key: FixtureKey): Uint8Array {
  return new Uint8Array(readFileSync(join(FIXTURES_DIR, FIXTURE_NAMES[key])));
}

export function fixtureText(key: FixtureKey): string {
  return readFileSync(join(FIXTURES_DIR, FIXTURE_NAMES[key]), "utf8");
}

/** NDJSON lines without the trailing empty split artifact. */
export function fixtureLines(key: FixtureKey): string[] {
  const lines = fixtureText(key).split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * Fixture bytes with every \n turned into \r\n (ONLCR-carry variant).
 * Built with plain Uint8Array ops instead of TextEncoder on purpose: under
 * vitest's jsdom environment TextEncoder is a Node-realm global, and its
 * arrays fail cross-realm toEqual comparisons against jsdom-realm typed
 * arrays even when byte-identical.
 */
export function fixtureBytesCrlf(key: FixtureKey): Uint8Array {
  const bytes = fixtureBytes(key);
  let linefeeds = 0;
  for (const byte of bytes) {
    if (byte === 0x0a) linefeeds += 1;
  }
  const out = new Uint8Array(bytes.length + linefeeds);
  let offset = 0;
  for (const byte of bytes) {
    if (byte === 0x0a) out[offset++] = 0x0d;
    out[offset++] = byte;
  }
  return out;
}
