/**
 * Pure helpers behind the prompt's `@`-mention tokens (UIUX.md §5.10).
 *
 * Kept out of RTL on purpose: the trigger boundary, the filter, the insertion
 * and the two-way-mirror prune are the load-bearing behaviour; pinning them as
 * plain functions makes the failure message name the rule, not a DOM node.
 */
import { describe, expect, it } from "vitest";

import {
  cellKindLabel,
  filterMentionCandidates,
  findMentionQuery,
  findMentionToken,
  insertMentionToken,
  MentionModel,
  pruneRefs,
  removeToken,
} from "../../src/models/Mention";

describe("MentionModel", () => {
  it("keeps a cached snapshot until query state changes", () => {
    const model = new MentionModel();
    const initial = model.getSnapshot();

    model.sync("plain text", 10);
    expect(model.getSnapshot()).toBe(initial);

    model.sync("@des", 4);
    expect(model.getSnapshot()).not.toBe(initial);
    expect(model.getSnapshot().query).toEqual({
      start: 0,
      end: 4,
      query: "des",
    });
  });

  it("dismisses the active token until the caret leaves it", () => {
    const model = new MentionModel();
    model.sync("@design", 7);
    model.dismiss();
    model.sync("@design!", 8);
    expect(model.getSnapshot().query).toBeNull();

    model.sync("@design! ", 9);
    model.sync("@next", 5);
    expect(model.getSnapshot().query).toEqual({
      start: 0,
      end: 5,
      query: "next",
    });
  });

  it("wraps the active index and resets it for a new query", () => {
    const model = new MentionModel();
    model.sync("@a", 2);
    model.setActiveIndex(2);
    model.moveActiveIndex(1, 3);
    expect(model.getSnapshot().activeIndex).toBe(0);

    model.sync("@b", 2);
    expect(model.getSnapshot().activeIndex).toBe(0);
  });
});

describe("findMentionQuery", () => {
  it("opens at the start of the text and after whitespace", () => {
    expect(findMentionQuery("@", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(findMentionQuery("@desi", 5)).toEqual({
      start: 0,
      end: 5,
      query: "desi",
    });
    expect(findMentionQuery("hi @des", 7)).toEqual({
      start: 3,
      end: 7,
      query: "des",
    });
    expect(findMentionQuery("line\n@x", 7)).toEqual({
      start: 5,
      end: 7,
      query: "x",
    });
  });

  it("never opens inside a word (an email address is ordinary text)", () => {
    expect(findMentionQuery("user@host", 9)).toBeNull();
    expect(findMentionQuery("me@example.com", 14)).toBeNull();
    expect(findMentionQuery("(@foo", 5)).toBeNull();
  });

  it("ends the query at whitespace", () => {
    expect(findMentionQuery("hi @des and", 10)).toBeNull();
    // The caret at/after the space has already left the token.
    expect(findMentionQuery("hi @des and", 8)).toBeNull();
    expect(findMentionQuery("hi @des ", 8)).toBeNull();
  });

  it("tracks the caret inside the query", () => {
    expect(findMentionQuery("hi @design", 6)).toEqual({
      start: 3,
      end: 6,
      query: "de",
    });
    expect(findMentionQuery("hi @design", 5)).toEqual({
      start: 3,
      end: 5,
      query: "d",
    });
    expect(findMentionQuery("hi @design", 4)).toEqual({
      start: 3,
      end: 4,
      query: "",
    });
  });

  it("clamps a caret past the end and ignores a caret before any @", () => {
    expect(findMentionQuery("@des", 99)).toEqual({
      start: 0,
      end: 4,
      query: "des",
    });
    expect(findMentionQuery("@des", 0)).toBeNull();
    expect(findMentionQuery("plain", 5)).toBeNull();
    expect(findMentionQuery("", 0)).toBeNull();
  });

  it("uses the most recent @ eligible at a boundary", () => {
    expect(findMentionQuery("@design and @res", 16)).toEqual({
      start: 12,
      end: 16,
      query: "res",
    });
  });
});

describe("insertMentionToken", () => {
  it("replaces the typed query span and adds one trailing space", () => {
    expect(insertMentionToken("@desi", 5, "design-v2")).toEqual({
      text: "@design-v2 ",
      caret: 11,
      token: "@design-v2",
    });
  });

  it("replaces only the live token, preserving the rest of the prompt", () => {
    const result = insertMentionToken(
      "Summarise @des and reconcile",
      14,
      "design-v2",
    );
    expect(result.text).toBe("Summarise @design-v2 and reconcile");
    expect(result.caret).toBe(20); // just after the token, before the existing space
    expect(result.text.slice(10, result.caret)).toBe("@design-v2");
  });

  it("does not double the space when the caret already sits before whitespace", () => {
    const result = insertMentionToken("@des and more", 4, "design-v2");
    expect(result.text).toBe("@design-v2 and more");
    expect(result.caret).toBe(10); // after the token, before the existing space
  });

  it("supports labels with spaces", () => {
    expect(insertMentionToken("@pend", 5, "pending run").text).toBe(
      "@pending run ",
    );
  });
});

describe("findMentionToken / removeToken", () => {
  it("finds whole tokens only", () => {
    expect(findMentionToken("summarise @design-v2 now", "design-v2")).toBe(10);
    expect(findMentionToken("summarise @design-v2", "design-v2")).toBe(10);
    expect(findMentionToken("user@host", "host")).toBe(-1);
    expect(findMentionToken("@design-v2", "design")).toBe(-1); // never a longer token's prefix
    expect(findMentionToken("@design", "design-v2")).toBe(-1);
    expect(findMentionToken("nothing", "design-v2")).toBe(-1);
  });

  it("removes the first token and folds one adjacent space", () => {
    expect(removeToken("Summarise @design-v2 and reconcile", "design-v2")).toBe(
      "Summarise and reconcile",
    );
    expect(removeToken("Summarise @design-v2", "design-v2")).toBe("Summarise");
    expect(removeToken("@design-v2 leads", "design-v2")).toBe("leads");
    expect(removeToken("@design-v2", "design-v2")).toBe("");
    expect(removeToken("keep @design-v2 and @design-v2", "design-v2")).toBe(
      "keep and @design-v2",
    );
  });

  it("removes a token whose label contains spaces", () => {
    expect(removeToken("waiting on @pending run now", "pending run")).toBe(
      "waiting on now",
    );
  });

  it("leaves the text untouched when the token is absent", () => {
    expect(removeToken("just prose", "design-v2")).toBe("just prose");
    expect(removeToken("user@host", "host")).toBe("user@host");
  });
});

describe("pruneRefs", () => {
  const labels: Record<string, string> = {
    a: "design-v2",
    b: "research-notes",
    c: "pending run",
  };
  const labelOf = (refId: string): string | undefined => labels[refId];

  it("drops refs whose token was edited out and preserves the rest in order", () => {
    expect(
      pruneRefs("only @research-notes remains", ["a", "b", "c"], labelOf),
    ).toEqual(["b"]);
    expect(
      pruneRefs("@design-v2 @pending run", ["a", "b", "c"], labelOf),
    ).toEqual(["a", "c"]);
    expect(pruneRefs("no tokens at all", ["a", "b"], labelOf)).toEqual([]);
  });

  it("keeps every ref while all tokens are present", () => {
    const prompt = "compare @design-v2 with @research-notes and @pending run";
    expect(pruneRefs(prompt, ["a", "b", "c"], labelOf)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("does not confuse a label prefix with its longer token", () => {
    const short: Record<string, string> = {
      short: "design",
      long: "design-v2",
    };
    expect(
      pruneRefs("see @design-v2", ["short", "long"], (id) => short[id]),
    ).toEqual(["long"]);
  });

  it("keeps a ref whose target cell is gone (no verifiable label)", () => {
    expect(pruneRefs("@design-v2", ["a", "deleted"], labelOf)).toEqual([
      "a",
      "deleted",
    ]);
  });
});

describe("filterMentionCandidates", () => {
  const candidates = [
    { id: "cell-1", label: "design-v2" },
    { id: "cell-2", label: "research-notes" },
    { id: "cell-3", label: "pending run" },
  ];

  it("matches label or id, case-insensitively, in document order", () => {
    expect(filterMentionCandidates("DESI", candidates)).toEqual([
      candidates[0],
    ]);
    expect(filterMentionCandidates("notes", candidates)).toEqual([
      candidates[1],
    ]);
    expect(filterMentionCandidates("cell-3", candidates)).toEqual([
      candidates[2],
    ]);
    expect(filterMentionCandidates("  ", candidates)).toEqual(candidates);
    expect(filterMentionCandidates("zzz", candidates)).toEqual([]);
  });
});

describe("cellKindLabel", () => {
  it("uses the product's words for each cell kind", () => {
    expect(cellKindLabel("agent")).toBe("chat");
    expect(cellKindLabel("markdown")).toBe("text");
    expect(cellKindLabel("xterm")).toBe("terminal");
  });
});
