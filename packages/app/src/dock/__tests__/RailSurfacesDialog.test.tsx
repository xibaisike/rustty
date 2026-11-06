import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { resetSharedGitQueryStore } from "../../components/git/sharedGitQueryStore";
import { ContextPanelRail } from "../adapters/ContextRail";
import { RailSurfacesSection } from "../components/rail/RailSurfacesDialog";
import { loadActivePanels, saveActivePanels } from "../sidebarPersistence";
import {
  resetSidebarRegistry,
  type SidebarPanelDef,
  visibleRightPanels,
} from "../surface/SidebarRegistry";

vi.mock("../../components/filesystem/WatchHub", () => ({
  WatchHub: class {
    start() {}
    close() {}
  },
}));

const makePanel = (id: string): SidebarPanelDef => ({
  id,
  icon: <svg data-icon={id} />,
  label: id.charAt(0).toUpperCase() + id.slice(1),
  content: () => null,
  position: "right",
});

const registry = [
  makePanel("info"),
  makePanel("files"),
  makePanel("search"),
  makePanel("git"),
];

/**
 * Rail + the Settings → Features surface editor against the real storage key,
 * as DockShell composes them: the rail no longer carries a configure control
 * (change add-settings-dialog-sections), so visibility is edited here and the
 * rail follows the persisted hidden set.
 */
function Shell() {
  const [composition, setComposition] = useState(() => {
    const saved = loadActivePanels();
    return {
      rightOrder: [...(saved.rightOrder ?? [])],
      rightHidden: [...(saved.rightHidden ?? [])],
    };
  });
  useEffect(() => {
    saveActivePanels({ leftOpen: false, leftWidth: 280, ...composition });
  }, [composition]);
  const visible = visibleRightPanels(registry, composition);
  return (
    <div>
      <ContextPanelRail
        panels={visible}
        onTogglePanel={() => {}}
        registry={registry}
        savedOrder={composition.rightOrder}
        onReorder={(order) =>
          setComposition((c) => ({ ...c, rightOrder: order }))
        }
      />
      <RailSurfacesSection
        registry={registry}
        savedOrder={composition.rightOrder}
        hidden={composition.rightHidden}
        onOrderChange={(order) =>
          setComposition((c) => ({ ...c, rightOrder: order }))
        }
        onHiddenChange={(hidden) =>
          setComposition((c) => ({ ...c, rightHidden: hidden }))
        }
      />
    </div>
  );
}

function railOrder(container: HTMLElement) {
  return [
    ...container.querySelectorAll<HTMLElement>(".ttyd-context-rail__item svg"),
  ].map((svg) => svg.getAttribute("data-icon"));
}

/** The section's rows, in render order (the drag handle is the row's button). */
function sectionRows() {
  const section = screen.getByRole("region", { name: "Rail panels" });
  return [
    ...section.querySelectorAll<HTMLElement>("button[aria-label^='Drag ']"),
  ].map((handle) => handle.parentElement as HTMLElement);
}

beforeEach(() => {
  resetSidebarRegistry();
  resetSharedGitQueryStore();
  localStorage.clear();
});

afterEach(() => cleanup());

describe("Settings → Features rail surfaces", () => {
  test("lists every right-side panel, visible and hidden alike", () => {
    render(<Shell />);

    // Even with nothing hidden, all four registered panels are rows.
    expect(
      screen
        .getAllByRole("checkbox")
        .map((el) => el.getAttribute("aria-label")),
    ).toEqual(["Info", "Files", "Search", "Git"]);
    expect(screen.getByText("Rail panels")).toBeTruthy();
  });

  test("a checkbox toggle hides the panel from the rail and persists the hidden set", async () => {
    render(<Shell />);

    fireEvent.click(screen.getByRole("checkbox", { name: "Files" }));

    await waitFor(() => {
      expect(railOrder(document.body)).toEqual(["info", "search", "git"]);
    });
    expect(loadActivePanels().rightHidden).toEqual(["files"]);
    // Only the hidden set — not a visible-list snapshot — was stored.
    expect(loadActivePanels().rightOrder).toEqual([]);
  });

  test("dragging a row handle reorders the rail", async () => {
    const { container } = render(<Shell />);

    const rows = sectionRows();
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () => new DOMRect(0, i * 40, 400, 36);
    });
    const firstHandle = rows[0].querySelector("button")!;

    // Move events must target an element and bubble to the document (where
    // dnd-kit listens); dispatching directly on `document` is not something
    // browsers do and confuses Base UI's outside-press handling.
    const bubbleTarget = rows[2];
    fireEvent.mouseDown(firstHandle, { button: 0, clientX: 8, clientY: 18 });
    fireEvent.mouseMove(bubbleTarget, { clientX: 8, clientY: 30 });
    fireEvent.mouseMove(bubbleTarget, { clientX: 8, clientY: 106 });
    fireEvent.mouseUp(bubbleTarget, { clientX: 8, clientY: 106 });
    // Let dnd-kit's post-drag click suppressor (≈200ms) expire before any
    // following test dispatches a click.
    await new Promise((resolve) => setTimeout(resolve, 250));

    await waitFor(() => {
      expect(loadActivePanels().rightOrder).toEqual([
        "files",
        "search",
        "info",
        "git",
      ]);
    });
    // And the rail beside the editor follows the row order.
    expect(railOrder(container)).toEqual(["files", "search", "info", "git"]);
  });

  test("show all clears the hidden set", async () => {
    render(<Shell />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Files" }));
    await waitFor(() =>
      expect(loadActivePanels().rightHidden).toEqual(["files"]),
    );

    // The same surface now offers the un-hide-everything action.
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    await waitFor(() => expect(loadActivePanels().rightHidden).toEqual([]));
    expect(railOrder(document.body)).toEqual([
      "info",
      "files",
      "search",
      "git",
    ]);
  });

  test("the hidden set survives a reload", async () => {
    render(<Shell />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Git" }));
    await waitFor(() =>
      expect(loadActivePanels().rightHidden).toEqual(["git"]),
    );
    cleanup();

    // Fresh mount reads the stored composition: git is off the rail…
    const second = render(<Shell />);
    expect(railOrder(second.container)).toEqual(["info", "files", "search"]);

    // …and the editor shows it unchecked, so it can be brought back.
    const gitBox = screen.getByRole("checkbox", { name: "Git" });
    expect(gitBox.getAttribute("aria-checked")).not.toBe("true");
  });

  test("a later-registered panel appears by default and can be hidden too", async () => {
    // Simulate a release that registers a new right-side panel after users
    // already saved state: persisted hidden set must not suppress it.
    saveActivePanels({
      leftOpen: false,
      leftWidth: 280,
      rightOrder: ["files", "info", "search", "git"],
      rightHidden: [],
    });
    registry.push(makePanel("tasks"));
    try {
      const { container } = render(<Shell />);
      // New panel appends after the saved order, visible by default.
      expect(railOrder(container)).toEqual([
        "files",
        "info",
        "search",
        "git",
        "tasks",
      ]);

      expect(
        screen
          .getByRole("checkbox", { name: "Tasks" })
          .getAttribute("aria-checked"),
      ).toBe("true");
      fireEvent.click(screen.getByRole("checkbox", { name: "Tasks" }));
      await waitFor(() =>
        expect(loadActivePanels().rightHidden).toEqual(["tasks"]),
      );
    } finally {
      registry.pop();
    }
  });
});
