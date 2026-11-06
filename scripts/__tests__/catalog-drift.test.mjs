// Drift guard (tasks 2.2/2.4 of openspec/changes/register-builtin-theme-catalog):
// the committed catalog must equal a fresh in-memory regeneration, and a
// hand-edited artifact must be detected with the stale file named.

import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  diffCatalog,
  diskCatalogAccess,
  generate,
} from "../generate-theme-catalog.mjs";

const rootDir = fileURLToPath(new URL("../..", import.meta.url));

describe("catalog drift", () => {
  it("the committed catalog matches regeneration from sources", async () => {
    const { files } = await generate({ rootDir });
    const stale = diffCatalog(files, diskCatalogAccess(rootDir));
    expect(
      stale,
      `stale artifacts: ${stale.join(", ")} — run npm run catalog:generate`,
    ).toEqual([]);
  }, 30_000);

  it("names the stale artifact when a catalog file was edited by hand", async () => {
    const { files } = await generate({ rootDir });
    const original = files.get("themes.json");
    expect(typeof original).toBe("string");
    // Simulate a hand edit of one theme color in the committed file.
    const tampered = original.replace("#282a36", "#282a37");
    expect(tampered).not.toBe(original);
    const stale = diffCatalog(files, {
      readFile: (rel) => {
        if (rel === "themes.json") return Buffer.from(tampered, "utf8");
        const content = files.get(rel);
        return content === undefined ? null : content;
      },
      listFiles: () => [...files.keys()],
    });
    expect(stale).toEqual(["themes.json"]);
  }, 30_000);

  it("names the stale artifact when an icon asset was edited by hand", async () => {
    const { files } = await generate({ rootDir });
    const target = [...files.keys()].find((rel) => rel.endsWith(".svg"));
    expect(target).toBeDefined();
    const stale = diffCatalog(files, {
      readFile: (rel) => {
        if (rel === target) return Buffer.from("<svg/>", "utf8");
        const content = files.get(rel);
        return content === undefined ? null : content;
      },
      listFiles: () => [...files.keys()],
    });
    expect(stale).toEqual([target]);
  }, 30_000);
});
