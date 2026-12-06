// Typography contract (spec: "Semantic Typography Scale").
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  join(__dirname, "../src/styles/typography.css"),
  "utf8",
);
const tokens = readFileSync(
  join(__dirname, "../src/styles/tokens.css"),
  "utf8",
);

const ROLES: Array<[string, string]> = [
  ["typography-markdown", "--text-markdown"],
  ["typography-code", "--text-code"],
  ["typography-ui-header", "--text-ui-header"],
  ["typography-ui-label", "--text-ui-label"],
  ["typography-meta", "--text-meta"],
  ["typography-micro", "--text-micro"],
];

describe("semantic typography scale", () => {
  it("defines size tokens for the roles", () => {
    for (const [, token] of ROLES) {
      expect(tokens, token).toContain(`${token}:`);
    }
  });

  it("exposes every role as a class addressing its size token", () => {
    for (const [role, token] of ROLES) {
      const body = css.match(new RegExp(`\\.${role}\\s*\\{([^}]+)\\}`));
      expect(body, role).toBeTruthy();
      expect(body![1]).toContain(`font-size: var(${token})`);
    }
  });

  it("gives headings a size hierarchy rather than only changing weight", () => {
    for (const [role, token] of [
      ["typography-h1", "--text-heading-1"],
      ["typography-h2", "--text-heading-2"],
      ["typography-h3", "--text-heading-3"],
    ]) {
      const body = css.match(new RegExp(`\\.${role}\\s*\\{([^}]+)\\}`));
      expect(body?.[1], role).toContain(`font-size: var(${token})`);
    }
    const sizes = [
      "--text-heading-1",
      "--text-heading-2",
      "--text-heading-3",
      "--text-markdown",
    ].map((token) =>
      Number(tokens.match(new RegExp(`${token}:\\s*([\\d.]+)rem`))?.[1]),
    );
    for (let i = 1; i < sizes.length; i++)
      expect(sizes[i - 1]).toBeGreaterThan(sizes[i]);
    expect(tokens).toMatch(/--font-sans:\s*"Epilogue"/);
    expect(tokens).toMatch(/--font-mono:\s*"JetBrains Mono"/);
    expect(css).toContain("font-family: var(--font-mono)");
  });

  it("pairs UI roles with pixel-rounded line-heights", () => {
    for (const role of [
      "typography-ui-header",
      "typography-ui-label",
      "typography-meta",
      "typography-micro",
    ]) {
      const body = css.match(new RegExp(`\\.${role}\\s*\\{([^}]+)\\}`))![1];
      expect(body, role).toMatch(/line-height:\s*round\(/);
    }
  });
});
