import { beforeEach, describe, expect, test, vi } from "vitest";

import {
  __resetGlobalChordsForTests,
  installGlobalChords,
  onGlobalChord,
} from "../globalChords";
import { __resetHotkeysForTests, setChord } from "../store";

function keydown(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  window.dispatchEvent(event);
  return event;
}

describe("global chord bus", () => {
  beforeEach(() => {
    __resetHotkeysForTests();
    __resetGlobalChordsForTests();
    installGlobalChords();
  });

  test("dispatches the default chords to subscribed listeners", () => {
    const searchFocus = vi.fn();
    const paletteOpen = vi.fn();
    onGlobalChord("search.focus", searchFocus);
    onGlobalChord("palette.open", paletteOpen);

    const event = keydown({ code: "KeyF", ctrlKey: true, shiftKey: true });
    expect(searchFocus).toHaveBeenCalledTimes(1);
    expect(paletteOpen).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);

    keydown({ code: "KeyP", ctrlKey: true, shiftKey: true });
    expect(paletteOpen).toHaveBeenCalledTimes(1);
  });

  test("never swallows editor-local find (Ctrl+F without shift)", () => {
    const searchFocus = vi.fn();
    onGlobalChord("search.focus", searchFocus);
    const event = keydown({ code: "KeyF", ctrlKey: true });
    expect(searchFocus).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  test("the two chords do not fire each other's listeners", () => {
    const searchFocus = vi.fn();
    const paletteOpen = vi.fn();
    onGlobalChord("search.focus", searchFocus);
    onGlobalChord("palette.open", paletteOpen);
    keydown({ code: "KeyP", ctrlKey: true, shiftKey: true });
    keydown({ code: "KeyF", ctrlKey: true, shiftKey: true });
    expect(searchFocus).toHaveBeenCalledTimes(1);
    expect(paletteOpen).toHaveBeenCalledTimes(1);
  });

  test("a rebound chord fires; the old one stops", () => {
    const paletteOpen = vi.fn();
    onGlobalChord("palette.open", paletteOpen);
    setChord("palette.open", {
      code: "KeyK",
      ctrl: true,
      meta: false,
      alt: false,
      shift: true,
    });
    keydown({ code: "KeyP", ctrlKey: true, shiftKey: true });
    expect(paletteOpen).not.toHaveBeenCalled();
    keydown({ code: "KeyK", ctrlKey: true, shiftKey: true });
    expect(paletteOpen).toHaveBeenCalledTimes(1);
  });

  test("unsubscribed listeners stop firing", () => {
    const searchFocus = vi.fn();
    const off = onGlobalChord("search.focus", searchFocus);
    off();
    keydown({ code: "KeyF", ctrlKey: true, shiftKey: true });
    expect(searchFocus).not.toHaveBeenCalled();
  });
});
