import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  getInfoSections,
  registerInfoSection,
  resetInfoSectionRegistry,
} from "../InfoSectionRegistry";
import { InfoPanel } from "../InfoPanel";

const Section = ({ text }: { text: string }) => () => <div>{text}</div>;

beforeEach(() => resetInfoSectionRegistry());
afterEach(cleanup);

describe("InfoSectionRegistry", () => {
  test("preserves registration order with the Session section first", () => {
    registerInfoSection({
      id: "session",
      title: "Session",
      content: Section({ text: "s" }),
      order: 0,
    });
    registerInfoSection({
      id: "processes",
      title: "Processes",
      content: Section({ text: "p" }),
    });
    registerInfoSection({
      id: "ports",
      title: "Ports",
      content: Section({ text: "x" }),
    });
    expect(getInfoSections().map((s) => s.id)).toEqual([
      "session",
      "processes",
      "ports",
    ]);
  });

  test("order hint places the Session section first regardless of registration order", () => {
    registerInfoSection({
      id: "processes",
      title: "Processes",
      content: Section({ text: "p" }),
    });
    registerInfoSection({
      id: "session",
      title: "Session",
      content: Section({ text: "s" }),
      order: 0,
    });
    expect(getInfoSections().map((s) => s.id)).toEqual([
      "session",
      "processes",
    ]);
  });

  test("rejects duplicate ids with a warning and keeps the first", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    registerInfoSection({
      id: "session",
      title: "Session",
      content: Section({ text: "s" }),
    });
    registerInfoSection({
      id: "session",
      title: "Duplicate",
      content: Section({ text: "dup" }),
    });
    expect(getInfoSections()).toHaveLength(1);
    expect(getInfoSections()[0].title).toBe("Session");
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  test("a contributed section failing stays local to its own frame", () => {
    // Contract: each section owns its loading/empty/error presentation.
    // A contributed section reporting its own error state must not disturb
    // the Session section.
    const SessionOk = () => (
      <div data-testid="session-body">session loaded</div>
    );
    const ContributedError = () => (
      <p className="info-empty" data-testid="contrib-error">
        Processes unavailable
      </p>
    );
    registerInfoSection({
      id: "session",
      title: "Session",
      content: SessionOk,
      order: 0,
    });
    registerInfoSection({
      id: "processes",
      title: "Processes",
      content: ContributedError,
    });

    render(<InfoPanel />);

    const titles = screen
      .getAllByRole("heading")
      .map((h) => h.textContent);
    expect(titles).toEqual(["Session", "Processes"]);
    expect(screen.getByTestId("session-body")).toBeTruthy();
    expect(screen.getByTestId("contrib-error")).toBeTruthy();
  });
});
