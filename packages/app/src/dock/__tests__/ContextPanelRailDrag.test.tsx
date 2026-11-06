import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { resetSharedGitQueryStore } from "../../components/git/sharedGitQueryStore";
import { ContextPanelRail } from "../adapters/ContextRail";
import { loadActivePanels, saveActivePanels } from "../sidebarPersistence";
import {
  resetSidebarRegistry,
  type SidebarPanelDef,
  visibleRightPanels,
} from "../surface/SidebarRegistry";

// Watch hub needs EventSource; the rail's git subscription stays idle here.
vi.mock("../../components/filesystem/WatchHub", () => ({
  WatchHub: class {
    start() {}
    close() {}
  },
}));

const makePanel = (id: string): SidebarPanelDef => ({
  id,
  icon: <svg data-icon={id} />,
  label: id,
  description: `${id} description`,
  content: () => null,
  position: "right",
});

const registry = [
  makePanel("info"),
  makePanel("files"),
  makePanel("search"),
  makePanel("git"),
];

/** Mirrors DockShell's rail composition wiring against the real storage key,
 * so a drag's persistence claim is checked end-to-end. */
function RailPersistenceHarness() {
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
    <ContextPanelRail
      panels={visible}
      onTogglePanel={() => {}}
      registry={registry}
      savedOrder={composition.rightOrder}
      onReorder={(order) =>
        setComposition((cur) => ({ ...cur, rightOrder: order }))
      }
    />
  );
}

/** jsdom lays out nothing; give the sortable nodes the vertical stack the
 * collision detection needs (36px pitch, as the reference dialog tests). */
function stubItemRects(container: HTMLElement) {
  const items = [
    ...container.querySelectorAll<HTMLElement>(".ttyd-context-rail__item"),
  ];
  items.forEach((el, i) => {
    const rect = () => new DOMRect(0, i * 36, 28, 28);
    el.getBoundingClientRect = rect;
  });
  return items;
}

function railOrder(container: HTMLElement) {
  return [
    ...container.querySelectorAll<HTMLElement>(".ttyd-context-rail__item svg"),
  ].map((svg) => svg.getAttribute("data-icon"));
}

async function dragItemTo(
  items: HTMLElement[],
  fromIndex: number,
  toIndex: number,
) {
  const start = items[fromIndex];
  // MouseSensor listens on the owner document once the activator mousedown
  // passes its 8px activation distance. Events must target an element and
  // bubble; browsers never dispatch input events on `document` itself.
  const bubbleTarget = items[Math.max(fromIndex, toIndex)];
  fireEvent.mouseDown(start, {
    button: 0,
    clientX: 14,
    clientY: fromIndex * 36 + 14,
  });
  // Cross the activation threshold…
  fireEvent.mouseMove(bubbleTarget, {
    clientX: 14,
    clientY: fromIndex * 36 + 24,
  });
  // …then travel to the target's middle and release.
  fireEvent.mouseMove(bubbleTarget, {
    clientX: 14,
    clientY: toIndex * 36 + 14,
  });
  fireEvent.mouseUp(bubbleTarget, { clientX: 14, clientY: toIndex * 36 + 14 });
  // dnd-kit suppresses the click that follows a completed drag for ~200ms;
  // let that guard expire so it can't swallow the next test's clicks.
  await new Promise((resolve) => setTimeout(resolve, 250));
}

beforeEach(() => {
  resetSidebarRegistry();
  resetSharedGitQueryStore();
  localStorage.clear();
});

afterEach(() => cleanup());

describe("rail icon drag reorder", () => {
  test("a drag between two icons reorders the rail and persists the order", async () => {
    const { container } = render(<RailPersistenceHarness />);
    expect(railOrder(container)).toEqual(["info", "files", "search", "git"]);
    const items = stubItemRects(container);

    // Drag "info" down onto "search".
    await dragItemTo(items, 0, 2);

    expect(railOrder(container)).toEqual(["files", "search", "info", "git"]);
    expect(loadActivePanels().rightOrder).toEqual([
      "files",
      "search",
      "info",
      "git",
    ]);

    // A remount (reload) restores the dragged order.
    cleanup();
    const second = render(<RailPersistenceHarness />);
    expect(railOrder(second.container)).toEqual([
      "files",
      "search",
      "info",
      "git",
    ]);
  });

  test("a click without drag movement still toggles the panel", async () => {
    const user = userEvent.setup();
    const toggled: string[] = [];
    render(
      <ContextPanelRail
        panels={registry}
        onTogglePanel={(id) => toggled.push(id)}
        registry={registry}
        savedOrder={[]}
        onReorder={() => {
          throw new Error("onReorder must not fire for a plain click");
        }}
      />,
    );
    // The MouseSensor needs 8px of travel to become a drag; a real click
    // (pointerdown→mousedown→click, no movement) reaches the toggle handler.
    await user.click(screen.getByRole("button", { name: "git" }));
    expect(toggled).toEqual(["git"]);
  });
});
