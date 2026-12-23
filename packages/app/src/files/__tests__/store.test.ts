import { beforeEach, describe, expect, test, vi } from "vitest";

import {
  addRoutingRule,
  getFileRouting,
  removeRoutingRule,
  resetFileRouting,
  setDefaultOpenArea,
  updateRoutingRule,
} from "../store";

describe("file routing store", () => {
  beforeEach(() => {
    resetFileRouting();
    localStorage.clear();
  });

  test("starts empty and defaults to the center area", () => {
    expect(getFileRouting()).toEqual({ rules: [], defaultArea: "center" });
  });

  test("adds a normalized rule and persists it", () => {
    expect(addRoutingRule(".py", "vim")).toEqual({ ok: true });
    expect(getFileRouting().rules).toEqual([{ suffix: "py", editor: "vim" }]);
    const raw = JSON.parse(localStorage.getItem("ttyd-file-routing") as string);
    expect(raw).toEqual({
      v: 1,
      data: { rules: [{ suffix: "py", editor: "vim" }], defaultArea: "center" },
    });
  });

  test("a rejected rule leaves the stored list unchanged", () => {
    addRoutingRule("py", "vim");
    const before = getFileRouting();
    const result = addRoutingRule("PY", "notebook");
    expect(result).toEqual({
      ok: false,
      message: "That suffix already has a rule.",
    });
    expect(getFileRouting()).toBe(before);
  });

  test("rejects invalid input with an actionable message", () => {
    expect(addRoutingRule("", "vim")).toEqual({
      ok: false,
      message: "Enter a suffix, for example py or spec.md.",
    });
    expect(addRoutingRule("a/b", "vim")).toMatchObject({ ok: false });
  });

  test("updates one rule's editor and removes it by case-insensitive key", () => {
    addRoutingRule("py", "vim");
    updateRoutingRule("PY", "notebook");
    expect(getFileRouting().rules).toEqual([
      { suffix: "py", editor: "notebook" },
    ]);
    removeRoutingRule(".Py");
    expect(getFileRouting().rules).toEqual([]);
  });

  test("stores the default area and falls back to center for unknown data", async () => {
    setDefaultOpenArea("bottom");
    expect(getFileRouting().defaultArea).toBe("bottom");

    vi.resetModules();
    localStorage.setItem(
      "ttyd-file-routing",
      JSON.stringify({
        v: 1,
        data: {
          rules: [{ suffix: "py", editor: "vim" }],
          defaultArea: "middle",
        },
      }),
    );
    const fresh = await import("../store");
    expect(fresh.getFileRouting()).toEqual({
      rules: [{ suffix: "py", editor: "vim" }],
      defaultArea: "center",
    });
  });

  test("drops unknown editors and malformed rules but keeps the rest", async () => {
    vi.resetModules();
    localStorage.setItem(
      "ttyd-file-routing",
      JSON.stringify({
        v: 1,
        data: {
          rules: [
            { suffix: "py", editor: "vim" },
            { suffix: "js", editor: "emacs" },
            { suffix: "a/b", editor: "monaco" },
            { suffix: "md", editor: "notebook" },
            { suffix: "PY", editor: "monaco" },
          ],
          defaultArea: "left",
        },
      }),
    );
    const fresh = await import("../store");
    expect(fresh.getFileRouting()).toEqual({
      rules: [
        { suffix: "py", editor: "vim" },
        { suffix: "md", editor: "notebook" },
      ],
      // A saved left area reads as the right zone.
      defaultArea: "right",
    });
  });

  test("falls back to defaults when the payload is corrupt", async () => {
    vi.resetModules();
    localStorage.setItem("ttyd-file-routing", "nope");
    const fresh = await import("../store");
    expect(fresh.getFileRouting()).toEqual({
      rules: [],
      defaultArea: "center",
    });
  });

  test("caps a stored list at 100 rules", async () => {
    vi.resetModules();
    const rules = Array.from({ length: 120 }, (_, index) => ({
      suffix: `s${index}`,
      editor: "monaco",
    }));
    localStorage.setItem(
      "ttyd-file-routing",
      JSON.stringify({ v: 1, data: { rules, defaultArea: "right" } }),
    );
    const fresh = await import("../store");
    expect(fresh.getFileRouting().rules).toHaveLength(100);
  });
});
