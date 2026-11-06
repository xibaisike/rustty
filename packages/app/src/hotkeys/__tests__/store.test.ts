import { beforeEach, describe, expect, test, vi } from "vitest";

import {
  __resetHotkeysForTests,
  getChord,
  getDefaultChord,
  getEffectiveChords,
  isOverridden,
  resetAllChords,
  resetChord,
  setChord,
} from "../store";
import { defaultChords } from "../types";

const altK = {
  code: "KeyK",
  meta: false,
  ctrl: true,
  alt: true,
  shift: false,
};

describe("hotkey store", () => {
  beforeEach(() => {
    __resetHotkeysForTests();
  });

  test("starts on the platform defaults", () => {
    expect(getEffectiveChords()).toEqual(defaultChords());
    expect(getChord("sidebar.toggle")).toEqual(
      getDefaultChord("sidebar.toggle"),
    );
    expect(isOverridden("sidebar.toggle")).toBe(false);
  });

  test("binds an override and persists only the override list", () => {
    expect(setChord("sidebar.toggle", altK)).toEqual({ ok: true });
    expect(getChord("sidebar.toggle")).toEqual(altK);
    expect(isOverridden("sidebar.toggle")).toBe(true);

    const raw = localStorage.getItem("ttyd-hotkeys");
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw as string);
    expect(parsed.v).toBe(1);
    expect(parsed.data.overrides["sidebar.toggle"]).toEqual(altK);
    expect(parsed.data.overrides["zone.right.toggle"]).toBeUndefined();
  });

  test("rejects a chord another action already owns, naming it", () => {
    const result = setChord("zone.right.toggle", getChord("sidebar.toggle"));
    expect(result).toEqual({ ok: false, owner: "sidebar.toggle" });
    expect(getChord("zone.right.toggle").code).toBe("KeyJ");
  });

  test("allows rebinding an action to its own chord", () => {
    expect(setChord("sidebar.toggle", getChord("sidebar.toggle"))).toEqual({
      ok: true,
    });
  });

  test("binding back to the default clears the override", () => {
    setChord("sidebar.toggle", altK);
    expect(isOverridden("sidebar.toggle")).toBe(true);
    expect(
      setChord("sidebar.toggle", getDefaultChord("sidebar.toggle")),
    ).toEqual({
      ok: true,
    });
    expect(isOverridden("sidebar.toggle")).toBe(false);
    const raw = JSON.parse(localStorage.getItem("ttyd-hotkeys") as string);
    expect(raw.data.overrides["sidebar.toggle"]).toBeUndefined();
  });

  test("reset removes one override; reset all removes every override", () => {
    setChord("sidebar.toggle", altK);
    setChord("zone.right.toggle", { ...altK, code: "KeyL" });
    resetChord("sidebar.toggle");
    expect(isOverridden("sidebar.toggle")).toBe(false);
    expect(isOverridden("zone.right.toggle")).toBe(true);
    resetAllChords();
    expect(getEffectiveChords()).toEqual(defaultChords());
  });

  test("keeps a valid entry when a neighbouring override is malformed", async () => {
    vi.resetModules();
    localStorage.setItem(
      "ttyd-hotkeys",
      JSON.stringify({
        v: 1,
        data: {
          overrides: {
            "sidebar.toggle": altK,
            "zone.right.toggle": { code: "KeyJ" },
            "not-an-action": altK,
          },
        },
      }),
    );
    const fresh = await import("../store");
    expect(fresh.getChord("sidebar.toggle")).toEqual(altK);
    expect(fresh.isOverridden("zone.right.toggle")).toBe(false);
    expect(fresh.getChord("zone.right.toggle").code).toBe("KeyJ");
  });

  test("falls back to defaults when the payload is corrupt", async () => {
    vi.resetModules();
    localStorage.setItem("ttyd-hotkeys", "{oops");
    const fresh = await import("../store");
    expect(fresh.getEffectiveChords()).toEqual(defaultChords());
  });
});
