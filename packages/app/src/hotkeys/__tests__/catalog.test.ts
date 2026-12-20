import { describe, expect, test } from "vitest";

import {
  chordEquals,
  defaultChords,
  formatChord,
  HOTKEY_ACTIONS,
  isChord,
  keyLabel,
} from "../types";

describe("hotkey catalog", () => {
  test("lists every shell action plus the terminal find", () => {
    expect(HOTKEY_ACTIONS.map((action) => action.id)).toEqual([
      "sidebar.toggle",
      "zone.right.toggle",
      ...Array.from(
        { length: 10 },
        (_, index) => `surface.activate.${index + 1}`,
      ),
      "terminal.find",
      "search.focus",
      "palette.open",
      "output.toggle",
      "ext-views.toggle",
    ]);
  });

  test("macOS defaults resolve Mod to Cmd", () => {
    const chords = defaultChords("mac");
    expect(chords["sidebar.toggle"]).toEqual({
      code: "KeyB",
      meta: true,
      ctrl: false,
      alt: false,
      shift: false,
    });
    expect(chords["surface.activate.1"].code).toBe("Digit1");
    expect(chords["surface.activate.10"].code).toBe("Digit0");
    expect(chords["terminal.find"].code).toBe("KeyF");
    // The workspace search and palette chords are Mod+Shift on both
    // platforms (Cmd on macOS, Ctrl elsewhere); they never collide with
    // editor-local Ctrl+F (no shift).
    for (const id of ["search.focus", "palette.open"] as const) {
      expect(chords[id]).toMatchObject({
        meta: true,
        ctrl: false,
        shift: true,
      });
    }
    expect(chords["search.focus"].code).toBe("KeyF");
    expect(chords["palette.open"].code).toBe("KeyP");
    expect(chords["output.toggle"]).toMatchObject({
      code: "KeyU",
      meta: true,
      ctrl: false,
      shift: true,
    });
    expect(chords["ext-views.toggle"]).toMatchObject({
      code: "KeyX",
      meta: true,
      ctrl: false,
      shift: true,
    });
  });

  test("Linux defaults resolve Mod to Control", () => {
    const chords = defaultChords("other");
    expect(chords["sidebar.toggle"]).toEqual({
      code: "KeyB",
      meta: false,
      ctrl: true,
      alt: false,
      shift: false,
    });
    expect(chords["zone.right.toggle"].code).toBe("KeyJ");
    for (const id of ["search.focus", "palette.open"] as const) {
      expect(chords[id]).toMatchObject({
        ctrl: true,
        meta: false,
        shift: true,
      });
    }
  });

  test("chords compare by code, so Shift+digit keeps its digit code", () => {
    const shifted = {
      code: "Digit1",
      meta: false,
      ctrl: true,
      alt: false,
      shift: true,
    };
    expect(shifted.code).toBe("Digit1");
    expect(chordEquals(shifted, { ...shifted })).toBe(true);
    expect(chordEquals(shifted, { ...shifted, code: "Digit2" })).toBe(false);
    expect(chordEquals(shifted, { ...shifted, shift: false })).toBe(false);
  });

  test("formatChord names modifiers per platform", () => {
    const mac = {
      code: "KeyB",
      meta: true,
      ctrl: false,
      alt: false,
      shift: true,
    };
    expect(formatChord(mac, "mac")).toBe("Shift+Cmd+B");
    expect(
      formatChord(
        { code: "Slash", meta: false, ctrl: true, alt: true, shift: false },
        "other",
      ),
    ).toBe("Ctrl+Alt+/");
  });

  test("keyLabel maps codes without relying on the character produced", () => {
    expect(keyLabel("KeyK")).toBe("K");
    expect(keyLabel("Digit0")).toBe("0");
    expect(keyLabel("BracketLeft")).toBe("[");
    expect(keyLabel("ArrowUp")).toBe("↑");
    expect(keyLabel("F5")).toBe("F5");
  });

  test("isChord rejects partial records", () => {
    expect(isChord({ code: "KeyB", meta: true })).toBe(false);
    expect(isChord(null)).toBe(false);
    expect(
      isChord({
        code: "KeyB",
        meta: true,
        ctrl: false,
        alt: false,
        shift: false,
      }),
    ).toBe(true);
  });
});
