import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_STRINGS,
  UiKitProvider,
  useIsRightToLeft,
  useUiKitDirection,
  useUiKitStrings,
} from "../src/i18n";

function Probe() {
  const strings = useUiKitStrings();
  const direction = useUiKitDirection();
  const rtl = useIsRightToLeft();
  return (
    <div>
      <span data-testid="close">{strings.close}</span>
      <span data-testid="cancel">{strings.cancel}</span>
      <span data-testid="file-tree-label">{strings.fileView.treeLabel}</span>
      <span data-testid="file-status-added">
        {strings.fileView.status.added}
      </span>
      <span data-testid="git-staged">{strings.gitView.staged}</span>
      <span data-testid="git-change-modified">
        {strings.gitView.change.modified}
      </span>
      <span data-testid="empty-idle-title">{strings.emptyState.idleTitle}</span>
      <span data-testid="empty-empty-title">
        {strings.emptyState.emptyTitle}
      </span>
      <span data-testid="direction">{direction}</span>
      <span data-testid="rtl">{String(rtl)}</span>
    </div>
  );
}

describe("i18n seam", () => {
  it("serves English defaults without a provider", () => {
    render(<Probe />);
    expect(screen.getByTestId("close")).toHaveTextContent(
      DEFAULT_STRINGS.close,
    );
    expect(screen.getByTestId("cancel")).toHaveTextContent(
      DEFAULT_STRINGS.cancel,
    );
    expect(screen.getByTestId("direction")).toHaveTextContent("ltr");
    expect(screen.getByTestId("rtl")).toHaveTextContent("false");
  });

  it("merges overrides over defaults", () => {
    render(
      <UiKitProvider strings={{ close: "Schließen" }}>
        <Probe />
      </UiKitProvider>,
    );
    expect(screen.getByTestId("close")).toHaveTextContent("Schließen");
    expect(screen.getByTestId("cancel")).toHaveTextContent(
      DEFAULT_STRINGS.cancel,
    );
    expect(screen.getByTestId("file-tree-label")).toHaveTextContent(
      DEFAULT_STRINGS.fileView.treeLabel,
    );
    expect(screen.getByTestId("git-staged")).toHaveTextContent(
      DEFAULT_STRINGS.gitView.staged,
    );
  });

  it("serves the surface group defaults", () => {
    render(<Probe />);
    expect(screen.getByTestId("file-tree-label")).toHaveTextContent("Files");
    expect(screen.getByTestId("file-status-added")).toHaveTextContent("Added");
    expect(screen.getByTestId("git-staged")).toHaveTextContent("Staged");
    expect(screen.getByTestId("git-change-modified")).toHaveTextContent(
      "Modified",
    );
  });

  it("serves the emptyState group defaults", () => {
    render(<Probe />);
    expect(screen.getByTestId("empty-idle-title")).toHaveTextContent(
      "Type a query to search",
    );
    expect(screen.getByTestId("empty-empty-title")).toHaveTextContent(
      "No results",
    );
  });

  it("merges a surface group over its defaults key by key", () => {
    render(
      <UiKitProvider strings={{ fileView: { treeLabel: "Dateien" } }}>
        <Probe />
      </UiKitProvider>,
    );
    expect(screen.getByTestId("file-tree-label")).toHaveTextContent("Dateien");
    // Untouched keys in the same group keep their English default.
    expect(screen.getByTestId("file-status-added")).toHaveTextContent(
      DEFAULT_STRINGS.fileView.status.added,
    );
  });

  it("merges the emptyState group over its defaults key by key", () => {
    render(
      <UiKitProvider strings={{ emptyState: { idleTitle: "Buscar" } }}>
        <Probe />
      </UiKitProvider>,
    );
    expect(screen.getByTestId("empty-idle-title")).toHaveTextContent("Buscar");
    // Untouched keys in the same group keep their English default.
    expect(screen.getByTestId("empty-empty-title")).toHaveTextContent(
      DEFAULT_STRINGS.emptyState.emptyTitle,
    );
  });

  it("merges the git group without disturbing the file group", () => {
    render(
      <UiKitProvider
        strings={{
          gitView: {
            staged: "Bereit",
            change: { ...DEFAULT_STRINGS.gitView.change, modified: "Geändert" },
          },
        }}
      >
        <Probe />
      </UiKitProvider>,
    );
    expect(screen.getByTestId("git-staged")).toHaveTextContent("Bereit");
    expect(screen.getByTestId("git-change-modified")).toHaveTextContent(
      "Geändert",
    );
    expect(screen.getByTestId("file-tree-label")).toHaveTextContent(
      DEFAULT_STRINGS.fileView.treeLabel,
    );
  });

  it("exposes the configured direction", () => {
    render(
      <UiKitProvider direction="rtl">
        <Probe />
      </UiKitProvider>,
    );
    expect(screen.getByTestId("direction")).toHaveTextContent("rtl");
    expect(screen.getByTestId("rtl")).toHaveTextContent("true");
  });
});
