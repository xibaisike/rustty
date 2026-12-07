import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { getFileRouting, resetFileRouting } from "../../../../../files/store";
import { FilesSection } from "../FilesSection";

function addSuffix(suffix: string): void {
  fireEvent.change(screen.getByLabelText("Suffix or file name"), {
    target: { value: suffix },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
}

describe("FilesSection", () => {
  beforeEach(() => {
    resetFileRouting();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  test("adds a rule and shows it with its editor", () => {
    render(<FilesSection />);
    expect(
      screen.getByText("No rules yet. Files open in Monaco."),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Editor"), {
      target: { value: "notebook" },
    });
    addSuffix(".spec.md");

    expect(screen.getByTestId("rule-spec.md")).toBeTruthy();
    expect(getFileRouting().rules).toEqual([
      { suffix: "spec.md", editor: "notebook" },
    ]);
    expect(
      (screen.getByLabelText("Suffix or file name") as HTMLInputElement).value,
    ).toBe("");
  });

  test("rejects a duplicate suffix inline and keeps one rule", () => {
    render(<FilesSection />);
    addSuffix("py");
    addSuffix(".PY");

    expect(screen.getByRole("alert").textContent).toContain(
      "That suffix already has a rule.",
    );
    expect(getFileRouting().rules).toHaveLength(1);
  });

  test("editing a row's editor updates the stored rule", () => {
    render(<FilesSection />);
    addSuffix("py");
    fireEvent.change(screen.getByLabelText("Editor for py"), {
      target: { value: "monaco" },
    });
    expect(getFileRouting().rules).toEqual([
      { suffix: "py", editor: "monaco" },
    ]);
  });

  test("removing a rule deletes only that rule", () => {
    render(<FilesSection />);
    addSuffix("py");
    addSuffix("md");
    fireEvent.click(screen.getByRole("button", { name: "Remove py" }));
    expect(getFileRouting().rules).toEqual([{ suffix: "md", editor: "vim" }]);
  });

  test("changing the default area persists for the next open", () => {
    render(<FilesSection />);
    fireEvent.change(screen.getByLabelText("Default open area"), {
      target: { value: "bottom" },
    });
    expect(getFileRouting().defaultArea).toBe("bottom");
  });

  test("Reset restores the defaults", () => {
    render(<FilesSection />);
    addSuffix("py");
    fireEvent.change(screen.getByLabelText("Default open area"), {
      target: { value: "left" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Reset file settings" }),
    );

    expect(getFileRouting()).toEqual({ rules: [], defaultArea: "center" });
    expect(
      screen.getByText("No rules yet. Files open in Monaco."),
    ).toBeTruthy();
  });
});
