import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  ContextPanelRail,
  ContextPanelRailItem,
} from "../adapters/ContextRail";
import {
  activeSurfaceOfZone,
  closeZone,
  getSurfaceZonesState,
  isRegisteredSurface,
  moveSurfaceToZone,
  resetSurfaceZonesStoreForTests,
  toggleSurface,
} from "../controller/SurfaceZonesController";
import { isLeftRailMember } from "../surface/leftRailMembership";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import { EDITOR_SURFACE_ID } from "../surface/surfaceInstances";

const makePanel = (id: string, description?: string): SidebarPanelDef => ({
  id,
  icon: <svg data-icon={id} />,
  label: id,
  description,
  content: () => null,
  position: "right",
});

const openMenu = async (): Promise<HTMLElement> =>
  waitFor(() => {
    const el = document.querySelector('[data-slot="dropdown-menu-content"]');
    if (!el) throw new Error("context menu not open");
    return el as HTMLElement;
  });

const menuItems = (menu: HTMLElement): HTMLElement[] => [
  ...menu.querySelectorAll<HTMLElement>(
    "div[role^='menuitem'], [role='menuitem'], button",
  ),
];

afterEach(() => cleanup());

describe("ContextPanelRailItem", () => {
  test("active panel is lit tonally and reports its state", () => {
    const { container } = render(
      <ContextPanelRailItem
        panel={makePanel("git")}
        isActive
        onSelect={() => {}}
      />,
    );
    const button = container.querySelector("button") as HTMLButtonElement;
    expect(button.className).toContain("ttyd-context-rail__item--active");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.getAttribute("aria-label")).toBe("git");
    // Tonal state carries no border indicator: no inline border style and
    // the state hook is the modifier class alone.
    expect(button.style.border).toBe("");
  });

  test("inactive icons stay quiet", () => {
    const { container } = render(
      <ContextPanelRailItem
        panel={makePanel("files")}
        isActive={false}
        onSelect={() => {}}
      />,
    );
    const button = container.querySelector("button") as HTMLButtonElement;
    expect(button.className).not.toContain("--active");
    expect(button.getAttribute("aria-pressed")).toBe("false");
  });

  test("hover presentation comes from the rail stylesheet's hover rule", () => {
    // The icon brightens toward the foreground tone on hover; in jsdom we
    // can at least pin that the item uses the stylesheet's single item class
    // (which owns the :hover rule) and no inline color overrides it.
    const { container } = render(
      <ContextPanelRailItem
        panel={makePanel("search")}
        isActive={false}
        onSelect={() => {}}
      />,
    );
    const button = container.querySelector("button") as HTMLButtonElement;
    expect(button.className).toBe("ttyd-context-rail__item");
    expect(button.getAttribute("style")).toBeNull();
  });

  test("clicking selects the panel id", () => {
    const seen: string[] = [];
    const { container } = render(
      <ContextPanelRailItem
        panel={makePanel("info")}
        isActive={false}
        onSelect={(id) => seen.push(id)}
      />,
    );
    fireEvent.click(container.querySelector("button")!);
    expect(seen).toEqual(["info"]);
  });

  test("an instance surface's menu offers the zones and no rail move", async () => {
    const { container } = render(
      <ContextPanelRailItem
        panel={makePanel(EDITOR_SURFACE_ID)}
        isActive={false}
        onSelect={() => {}}
      />,
    );
    fireEvent.contextMenu(container.querySelector("button")!);

    // The surface lives in the right zone, so the kit withholds that move;
    // the rail is never offered to an instance surface.
    const menu = await openMenu();
    expect(menuItems(menu).map((el) => el.textContent)).toEqual([
      "Move to bottom zone",
    ]);
  });
});

describe("ContextPanelRail", () => {
  const panels = [makePanel("info"), makePanel("files"), makePanel("git")];

  /** The rail as the shell wires it: store-driven lit state, store actions. */
  function Harness() {
    return (
      <ContextPanelRail
        panels={panels}
        onTogglePanel={toggleSurface}
        registry={panels}
      />
    );
  }

  const pressed = (label: string) =>
    screen.getByRole("button", { name: label }).getAttribute("aria-pressed");

  beforeEach(() => {
    resetSidebarRegistry();
    resetSurfaceZonesStoreForTests();
    localStorage.clear();
    for (const panel of panels) registerSidebarPanel(panel);
  });

  afterEach(() => {
    cleanup();
  });

  test("renders one item button per surface plus the caller's foot slot", () => {
    render(
      <ContextPanelRail
        panels={panels}
        onTogglePanel={() => {}}
        footer={<span data-testid="foot">v0.0.0</span>}
      />,
    );
    const rail = screen.getByRole("navigation", { name: "Panel surfaces" });
    expect(rail.className).toBe("ttyd-context-rail");
    // Three surfaces, no extra chrome: panel visibility is edited in
    // Settings → Features, not from a configure button here.
    expect(screen.getAllByRole("button")).toHaveLength(3);
    const foot = rail.querySelector(".ttyd-context-rail__foot");
    expect(foot?.contains(screen.getByTestId("foot"))).toBe(true);
    // Fresh profile: the right zone is open on info — exactly that icon lit.
    expect(pressed("info")).toBe("true");
    expect(pressed("files")).toBe("false");
  });

  test("an empty rail keeps its column so the shell's right edge stays put", () => {
    const { container } = render(
      <ContextPanelRail panels={[]} onTogglePanel={() => {}} />,
    );
    // Nothing to open, but the strip still renders (and Settings → Features
    // is where hidden panels are brought back).
    expect(container.querySelector("nav.ttyd-context-rail")).not.toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  test("one lit icon per open zone; several lit when several zones are open", () => {
    render(<Harness />);
    // files moves to the bottom zone and opens there: two zones, two lit
    // icons, one per zone.
    act(() => moveSurfaceToZone("files", "bottom"));

    expect(pressed("info")).toBe("true");
    expect(pressed("files")).toBe("true");
    expect(pressed("git")).toBe("false");
  });

  test("no zone lights a second icon", () => {
    render(<Harness />);
    // Activating git in the right zone replaces info there: only git lit.
    act(() => toggleSurface("git"));
    expect(pressed("git")).toBe("true");
    expect(pressed("info")).toBe("false");
  });

  test("activating an icon of a surface in a closed zone opens its zone", () => {
    render(<Harness />);
    act(() => closeZone("right"));

    expect(pressed("info")).toBe("false");
    // Click the files icon: its zone (right, closed) opens with it active.
    fireEvent.click(screen.getByRole("button", { name: "files" }));
    expect(pressed("files")).toBe("true");
    expect(activeSurfaceOfZone(getSurfaceZonesState(), "right")).toBe("files");
  });

  test("clicking the lit icon of an open zone closes that zone", () => {
    render(<Harness />);
    expect(pressed("info")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "info" }));
    expect(pressed("info")).toBe("false");
    expect(activeSurfaceOfZone(getSurfaceZonesState(), "right")).toBeNull();
  });

  test("hover opens the tooltip with label + description, portaled outside the rail", async () => {
    const user = userEvent.setup();
    const described = [
      makePanel("info", "Session state, cwd, branch and change counts."),
      makePanel("git", "Review and manage uncommitted changes."),
    ];
    render(<ContextPanelRail panels={described} onTogglePanel={() => {}} />);
    const rail = screen.getByRole("navigation", { name: "Panel surfaces" });

    await user.hover(screen.getByRole("button", { name: "git" }));

    const tip = await waitFor(() => {
      const el = document.querySelector('[data-slot="tooltip-content"]');
      if (!el) throw new Error("tooltip not open yet");
      return el as HTMLElement;
    });
    // Both lines: label and description.
    expect(tip.textContent).toContain("git");
    expect(tip.textContent).toContain("Review and manage uncommitted changes.");
    // The tooltip never renders inside the rail column — it portals out and
    // opens toward the workspace.
    expect(rail.contains(tip)).toBe(false);
  });

  test("arrow keys cycle focus through the icons, as on the activity bar", () => {
    render(<Harness />);
    const buttons = ["info", "files", "git"].map((label) =>
      screen.getByRole("button", { name: label }),
    );
    buttons[0].focus();
    const toolbar = screen.getByRole("toolbar");
    fireEvent.keyDown(toolbar, { key: "ArrowDown" });
    expect(document.activeElement).toBe(buttons[1]);
    fireEvent.keyDown(toolbar, { key: "ArrowDown" });
    expect(document.activeElement).toBe(buttons[2]);
    // Wraps past the end…
    fireEvent.keyDown(toolbar, { key: "ArrowDown" });
    expect(document.activeElement).toBe(buttons[0]);
    // …and backwards past the start.
    fireEvent.keyDown(toolbar, { key: "ArrowUp" });
    expect(document.activeElement).toBe(buttons[2]);
  });

  test("an icon's move menu parks the panel on the left rail", async () => {
    render(<Harness />);
    fireEvent.contextMenu(screen.getByRole("button", { name: "files" }));

    const menu = await openMenu();
    const items = menuItems(menu);
    expect(items.map((el) => el.textContent)).toEqual([
      "Move to bottom zone",
      "Move to left rail",
    ]);
    fireEvent.click(items[1] as HTMLElement);

    await waitFor(() => expect(isLeftRailMember("files")).toBe(true));
    // It left the zone layout: no zone can claim it any more.
    expect(isRegisteredSurface("files")).toBe(false);
  });
});
