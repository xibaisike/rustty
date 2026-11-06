/**
 * Chord capture (app-hotkeys spec): Escape cancels, a bare modifier never
 * becomes a binding, and a chord needs at least one of Cmd/Ctrl/Alt so plain
 * typing can't be captured accidentally.
 */

import type { Chord } from "./types";

export type CaptureResult =
  | { kind: "chord"; chord: Chord }
  | { kind: "cancel" }
  | { kind: "invalid"; reason: CaptureReason };

export type CaptureReason = "modifier-only" | "no-modifier" | "unsupported-key";

const MODIFIER_CODES = new Set([
  "ShiftLeft",
  "ShiftRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
]);

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta"]);

export interface CaptureEvent {
  code: string;
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

export function captureChord(event: CaptureEvent): CaptureResult {
  if (event.key === "Escape" || event.code === "Escape") {
    return { kind: "cancel" };
  }
  if (MODIFIER_CODES.has(event.code) || MODIFIER_KEYS.has(event.key)) {
    return { kind: "invalid", reason: "modifier-only" };
  }
  if (!event.code || event.code === "Dead" || event.code === "Unidentified") {
    return { kind: "invalid", reason: "unsupported-key" };
  }
  if (!event.metaKey && !event.ctrlKey && !event.altKey) {
    return { kind: "invalid", reason: "no-modifier" };
  }
  return {
    kind: "chord",
    chord: {
      code: event.code,
      meta: event.metaKey,
      ctrl: event.ctrlKey,
      alt: event.altKey,
      shift: event.shiftKey,
    },
  };
}

export function captureMessage(reason: CaptureReason): string {
  switch (reason) {
    case "modifier-only":
      return "Keep holding Cmd, Ctrl, or Alt and press another key.";
    case "no-modifier":
      return "Shortcuts need Cmd, Ctrl, or Alt.";
    case "unsupported-key":
      return "That key can't be used as a shortcut.";
  }
}
