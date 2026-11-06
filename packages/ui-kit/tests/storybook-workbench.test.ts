// Workbench configuration contract (change add-ui-kit task 6.2; spec:
// "Storybook Workbench"). The theme toggle is Storybook machinery, so what the
// kit owns is verified here: the preview wires the addon to the `.dark` class,
// loads the kit's style entry, and never reaches into a consuming app.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "..");
const preview = readFileSync(join(root, ".storybook/preview.tsx"), "utf8");
const main = readFileSync(join(root, ".storybook/main.ts"), "utf8");

describe("workbench configuration", () => {
  it("wires a light/dark toolbar toggle to the `.dark` class on the preview root", () => {
    expect(main).toContain('"@storybook/addon-themes"');
    expect(preview).toContain("withThemeByClassName");
    expect(preview).toMatch(/themes:\s*\{\s*light:\s*"",\s*dark:\s*"dark"\s*\}/);
    expect(preview).toMatch(/defaultTheme:\s*"light"/);
  });

  it("styles stories from the kit's own style entry", () => {
    expect(preview).toContain('import "../src/styles.css"');
  });

  it("renders every story inside the kit provider", () => {
    expect(preview).toContain("UiKitProvider");
    expect(preview).toMatch(/decorators:\s*\[withThemeToggle,\s*withProvider\]/);
  });

  it("builds only from kit sources — no consuming app is imported", () => {
    const imports = [...preview.matchAll(/from "([^"]+)"/g), ...main.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);

    for (const specifier of imports) {
      expect(specifier, specifier).not.toMatch(/packages\/app|@ttyx\/app|@openchamber/);
    }
    expect(main).toContain('"../stories/**/*.stories.tsx"');
  });

  it("runs Tailwind 4 over the kit so its utilities are generated", () => {
    expect(main).toContain("@tailwindcss/vite");
    expect(main).toMatch(/viteFinal/);
  });
});
