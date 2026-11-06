import { describe, expect, test } from "vitest";

import { captureChord } from "../capture";

const base = {
  key: "k",
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
};

describe("chord capture", () => {
  test("records a modified code, ignoring the produced character", () => {
    expect(
      captureChord({
        ...base,
        code: "Digit1",
        key: "!",
        ctrlKey: true,
        shiftKey: true,
      }),
    ).toEqual({
      kind: "chord",
      chord: {
        code: "Digit1",
        meta: false,
        ctrl: true,
        alt: false,
        shift: true,
      },
    });
  });

  test("Escape cancels without producing a chord", () => {
    expect(captureChord({ ...base, code: "Escape", key: "Escape" })).toEqual({
      kind: "cancel",
    });
  });

  test("a bare modifier never becomes a binding", () => {
    expect(
      captureChord({
        ...base,
        code: "ShiftLeft",
        key: "Shift",
        shiftKey: true,
      }),
    ).toEqual({ kind: "invalid", reason: "modifier-only" });
    expect(
      captureChord({ ...base, code: "MetaLeft", key: "Meta", metaKey: true }),
    ).toEqual({ kind: "invalid", reason: "modifier-only" });
  });

  test("requires Cmd, Ctrl, or Alt", () => {
    expect(captureChord({ ...base, code: "KeyK" })).toEqual({
      kind: "invalid",
      reason: "no-modifier",
    });
  });

  test("rejects keys with no physical code", () => {
    expect(
      captureChord({ ...base, code: "Dead", key: "Dead", ctrlKey: true }),
    ).toEqual({ kind: "invalid", reason: "unsupported-key" });
    expect(
      captureChord({ ...base, code: "", key: "Unidentified", ctrlKey: true }),
    ).toEqual({ kind: "invalid", reason: "unsupported-key" });
  });
});
