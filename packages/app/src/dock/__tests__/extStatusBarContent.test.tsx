// What an extension's item colors resolve to in the kit's tokens: a theme id
// maps to the token that carries it, a plain CSS color is used as written,
// and an id the kit does not know is dropped rather than painted.
import { describe, expect, it } from "vitest";
import { codiconIcon, statusColors } from "../adapters/extStatusBarContent";

describe("statusColors", () => {
  it.each([
    ["statusBarItem.warningBackground", "var(--status-warning-background)"],
    ["statusBarItem.errorBackground", "var(--status-error-background)"],
    ["statusBarItem.remoteBackground", "var(--status-info-background)"],
  ])("resolves %s to its semantic background token", (id, token) => {
    expect(statusColors({ backgroundColor: id })).toEqual({
      color: undefined,
      backgroundColor: token,
    });
  });

  it("resolves a theme foreground on its own", () => {
    expect(statusColors({ color: "statusBarItem.warningForeground" })).toEqual({
      color: "var(--warning-text)",
      backgroundColor: undefined,
    });
  });

  it("keeps a plain CSS color as written", () => {
    expect(statusColors({ color: "#ff8800" })).toEqual({
      color: "#ff8800",
      backgroundColor: undefined,
    });
    expect(statusColors({ color: "rgb(255 136 0)" })).toEqual({
      color: "rgb(255 136 0)",
      backgroundColor: undefined,
    });
  });

  it("drops a theme id the kit does not know", () => {
    expect(statusColors({ color: "statusBarItem.madeUp" })).toEqual({
      color: undefined,
      backgroundColor: undefined,
    });
  });
});

describe("codiconIcon", () => {
  it("keeps the exact codicon id when the kit has no sprite counterpart", () => {
    expect(codiconIcon("symbol-constructor")).toEqual({
      icon: null,
      codicon: "symbol-constructor",
      spin: false,
    });
    expect(codiconIcon("loading~spin")).toEqual({
      icon: "loader",
      codicon: "loading",
      spin: true,
    });
    expect(codiconIcon("")).toBeNull();
  });
});
