import { useState } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { FileDiff } from "../../../utils/gitApi";
import { fetchFileDiff } from "../../../utils/gitApi";
import { encodeGitDiffTarget } from "../GitPanel";
import { GitDiffView, GitDiffViewer } from "../GitDiffViewer";

// The container wires the service call; commitId must ride along unchanged.
vi.mock("../../../utils/gitApi", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../utils/gitApi")>();
  return { ...actual, fetchFileDiff: vi.fn() };
});

vi.mock("@ttyx/ui-kit/monaco", async () => await import("../../../testkit/kitMonaco"));

import { latestDiffEditorProps } from "../../../testkit/kitMonaco";

const textDiff: FileDiff = {
  oldPath: "src/a.ts",
  newPath: "src/a.ts",
  availability: "text",
  truncated: false,
  hunks: [],
  oldText: "<script>alert(1)</script>\nunchanged\n",
  newText: "safe\nunchanged\n",
};

afterEach(cleanup);

describe("git diff viewer container", () => {
  test("forwards commitId when the target's source is commit", async () => {
    vi.mocked(fetchFileDiff).mockResolvedValue({
      oldPath: "src/app.ts",
      newPath: "src/app.ts",
      oldText: "",
      newText: "",
      availability: "text",
      hunks: [],
      truncated: false,
    });
    render(
      <GitDiffViewer
        contentId={encodeGitDiffTarget({
          sessionId: "s1",
          cwd: "/repo",
          path: "src/app.ts",
          source: "commit",
          commitId: "cafe1234cafe",
        })}
      />,
    );
    await waitFor(() => expect(fetchFileDiff).toHaveBeenCalled());
    expect(vi.mocked(fetchFileDiff).mock.calls[0]?.[1]).toMatchObject({
      path: "src/app.ts",
      oldPath: undefined,
      source: "commit",
      stashId: undefined,
      commitId: "cafe1234cafe",
    });
  });
});

describe("GitDiffView", () => {
  test("renders the unified editor safely and switches segmented layouts", () => {
    function Harness() {
      const [layout, setLayout] = useState<"inline" | "sideBySide">("inline");
      return (
        <GitDiffView
          diff={textDiff}
          error={null}
          loading={false}
          layout={layout}
          onLayout={setLayout}
        />
      );
    }
    const { container } = render(<Harness />);
    expect(container.querySelector("script")).toBeNull();
    // The kit header names the document as crumbs and carries the layout pair.
    expect(screen.getByText("a.ts")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Inline diff" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    // Inline by default: the kit surface gets unified layout + both documents.
    expect(latestDiffEditorProps()?.unified).toBe(true);
    expect(latestDiffEditorProps()?.language).toBe("typescript");
    expect(screen.getByTestId("kit-monaco-diff-original").textContent).toContain(
      "<script>alert(1)</script>",
    );
    expect(screen.getByTestId("kit-monaco-diff-modified").textContent).toContain(
      "safe",
    );

    fireEvent.click(screen.getByRole("button", { name: "Side-by-side diff" }));
    expect(
      screen
        .getByRole("button", { name: "Side-by-side diff" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(latestDiffEditorProps()?.unified).toBe(false);
    expect(screen.getByTestId("kit-monaco-diff-original").textContent).toContain(
      "<script>alert(1)</script>",
    );
    expect(screen.getByTestId("kit-monaco-diff-modified").textContent).toContain(
      "safe",
    );
    expect(container.querySelector("script")).toBeNull();
  });

  test.each([
    ["binary", "Binary diff is unavailable."],
    ["oversized", "Diff exceeds the display limit."],
    ["unavailable", "Diff is unavailable."],
  ] as const)("renders the %s state", (availability, message) => {
    render(
      <GitDiffView
        diff={{
          ...textDiff,
          availability,
          oldText: null,
          newText: null,
        }}
        error={null}
        loading={false}
        layout="inline"
        onLayout={() => undefined}
      />,
    );
    expect(screen.getByText(message)).toBeTruthy();
    expect(document.querySelector('[data-testid="kit-monaco-diff-stub"]')).toBeNull();
  });

  test("keeps editors out of the loading and error states", () => {
    const { container, unmount } = render(
      <GitDiffView
        diff={null}
        error={null}
        loading
        layout="inline"
        onLayout={() => undefined}
      />,
    );
    expect(screen.getByText("Loading diff…")).toBeTruthy();
    expect(container.querySelector('[data-testid="kit-monaco-diff-stub"]')).toBeNull();
    unmount();

    render(
      <GitDiffView
        diff={null}
        error={new Error("boom")}
        loading={false}
        layout="inline"
        onLayout={() => undefined}
      />,
    );
    expect(screen.getByText("boom")).toBeTruthy();
  });
});
