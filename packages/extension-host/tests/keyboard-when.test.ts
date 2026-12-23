import { describe, expect, it } from "vitest";
import { compileWhen } from "../src/keyboard/when.js";

const holds = (
  clause: string,
  context: Record<string, unknown> = {},
): boolean => compileWhen(clause)((key) => context[key]);

describe("a keybinding's when clause", () => {
  it("reads a bare key as the key holding", () => {
    expect(holds("editorTextFocus", { editorTextFocus: true })).toBe(true);
    expect(holds("editorTextFocus", { editorTextFocus: false })).toBe(false);
    expect(holds("vim.mode", { "vim.mode": "Normal" })).toBe(true);
    expect(holds("vim.mode", { "vim.mode": "" })).toBe(false);
  });

  it("reads a key nothing set as not holding", () => {
    expect(holds("inDebugRepl")).toBe(false);
    expect(holds("!inDebugRepl")).toBe(true);
  });

  it("combines with and, or, not and parentheses", () => {
    const context = {
      editorTextFocus: true,
      "vim.active": true,
      listFocus: false,
    };

    expect(holds("editorTextFocus && vim.active", context)).toBe(true);
    expect(holds("editorTextFocus && listFocus", context)).toBe(false);
    expect(holds("listFocus || vim.active", context)).toBe(true);
    expect(holds("editorTextFocus && !listFocus", context)).toBe(true);
    expect(holds("!(listFocus || !vim.active)", context)).toBe(true);
    expect(
      holds("(listFocus || vim.active) && !editorTextFocus", context),
    ).toBe(false);
  });

  it("compares a key with a value", () => {
    const context = { "vim.mode": "Normal", count: 3, flag: true };

    expect(holds("vim.mode == 'Normal'", context)).toBe(true);
    expect(holds("vim.mode === 'Normal'", context)).toBe(true);
    expect(holds("vim.mode != 'Insert'", context)).toBe(true);
    expect(holds("vim.mode !== 'Normal'", context)).toBe(false);
    expect(holds("vim.mode == 'Insert'", context)).toBe(false);
    expect(holds("count == 3", context)).toBe(true);
    expect(holds("count != 4", context)).toBe(true);
    expect(holds("flag == true", context)).toBe(true);
    expect(holds("flag == false", context)).toBe(false);
  });

  it("takes a double quote as an ordinary character of a word", () => {
    expect(holds('vim.mode == "Normal"', { "vim.mode": "Normal" })).toBe(false);
    expect(holds('vim.mode == "Normal"', { "vim.mode": '"Normal"' })).toBe(
      true,
    );
  });

  it("compares a key with the word a comparison names, never with a key", () => {
    expect(holds("mode == other", { mode: "b", other: "b" })).toBe(false);
    expect(holds("mode == b", { mode: "b", other: "c" })).toBe(true);
  });

  it("orders a key against a number", () => {
    const context = { count: 3, mode: "Normal" };

    expect(holds("count > 2", context)).toBe(true);
    expect(holds("count >= 3", context)).toBe(true);
    expect(holds("count < 3", context)).toBe(false);
    expect(holds("count <= 3", context)).toBe(true);
    expect(holds("mode > 2", context)).toBe(false);
    expect(holds("count > x", context)).toBe(false);
  });

  it("reads a key name that holds the characters a mode name uses", () => {
    const context = { "vim.use<C-a>": true, "vim.use<C-BS>": false };

    expect(holds("vim.use<C-a>", context)).toBe(true);
    expect(holds("vim.use<C-BS>", context)).toBe(false);
    expect(holds("vim.use<C-a> && !vim.use<C-BS>", context)).toBe(true);
  });

  it("matches a value against a pattern literal", () => {
    const context = { resourceFilename: "main.tsx" };

    expect(holds("resourceFilename =~ /\\.tsx$/", context)).toBe(true);
    expect(holds("resourceFilename =~ /\\.TSX$/i", context)).toBe(true);
    expect(holds("resourceFilename =~ /\\.ts$/", context)).toBe(false);
    expect(holds("resourceFilename =~ '/\\.tsx$/'", context)).toBe(true);
  });

  it("reads the right side of in as the name of a key", () => {
    const context = { mode: "b", modes: ["a", "b"], flags: { b: 1 } };

    expect(holds("mode in modes", context)).toBe(true);
    expect(holds("mode not in modes", context)).toBe(false);
    expect(holds("mode in flags", context)).toBe(true);
    expect(holds("mode in 'a,b,c'", context)).toBe(false);
    expect(holds("mode in nothing", context)).toBe(false);
  });

  it("never holds a clause it cannot read", () => {
    expect(holds("editorTextFocus &&", { editorTextFocus: true })).toBe(false);
    expect(holds("(editorTextFocus", { editorTextFocus: true })).toBe(false);
    expect(holds("editorTextFocus)", { editorTextFocus: true })).toBe(false);
    expect(holds("'unterminated", {})).toBe(false);
    expect(holds("mode = 'Normal'", { mode: "Normal" })).toBe(false);
    expect(holds("mode =~ /unclosed", { mode: "Normal" })).toBe(false);
    expect(holds("!", { editorTextFocus: true })).toBe(false);
    expect(holds("not", { editorTextFocus: true })).toBe(false);
  });

  it("reads an empty clause as holding", () => {
    expect(holds("")).toBe(true);
  });
});
