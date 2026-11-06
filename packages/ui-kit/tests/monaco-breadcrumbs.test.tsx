// Covers the VSCode-style breadcrumb bar: segment order, chevron separators,
// the leaf's glyph/current marker, disambiguation in its hover text, the
// button variant when the caller can navigate, and its two dropdown families —
// a path level's siblings and the document's symbol trail.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UiKitProvider } from "../src/i18n";
import { MonacoBreadcrumbs } from "../src/monaco/breadcrumbs";

afterEach(cleanup);

function items(container: HTMLElement) {
  return [
    ...container.querySelectorAll<HTMLElement>(
      '[data-slot="monaco-breadcrumbs-item"]',
    ),
  ];
}

describe("MonacoBreadcrumbs", () => {
  it("renders root plus segments, chevrons, and a leaf glyph", () => {
    const { container } = render(
      <MonacoBreadcrumbs path="packages/ui/src/index.ts" />,
    );
    expect(items(container).map((node) => node.textContent)).toEqual([
      "workspace",
      "packages",
      "ui",
      "src",
      "index.ts",
    ]);
    expect(
      container.querySelectorAll('[data-slot="monaco-breadcrumbs-separator"]'),
    ).toHaveLength(4);
    const leaf = container.querySelector(
      '[data-slot="monaco-breadcrumbs-item"][aria-current="page"]',
    );
    expect(leaf?.querySelector("svg")).not.toBeNull();
    // Non-navigable crumbs stay static text.
    expect(items(container)[1].tagName).toBe("SPAN");
  });

  it("navigates to every segment when the caller can open folders", () => {
    const onNavigate = vi.fn();
    const { container } = render(
      <MonacoBreadcrumbs
        path="src/main.rs"
        rootLabel="ttyx"
        onNavigate={onNavigate}
      />,
    );
    const crumbs = items(container);
    expect(crumbs.map((node) => node.tagName)).toEqual([
      "BUTTON",
      "BUTTON",
      "BUTTON",
    ]);

    fireEvent.click(crumbs[0]);
    expect(onNavigate).toHaveBeenLastCalledWith("");
    fireEvent.click(crumbs[1]);
    expect(onNavigate).toHaveBeenLastCalledWith("src");
    fireEvent.click(crumbs[2]);
    expect(onNavigate).toHaveBeenLastCalledWith("src/main.rs");
  });

  it("keeps the disambiguating folders in the leaf's hover text", () => {
    const { container } = render(
      <MonacoBreadcrumbs
        path="packages/ui/src/index.ts"
        candidates={["packages/web/src/index.ts"]}
      />,
    );
    const leaf = items(container).at(-1) as HTMLElement;
    // The full path is already painted; the separating run is only a tooltip.
    expect(leaf.title).toContain("packages/ui/src/index.ts");
    expect(leaf.title).toContain("ui/src");
    expect(
      container.querySelector('[data-slot="monaco-breadcrumbs-item"]')
        ?.textContent,
    ).not.toContain("ui/src");
  });

  it("takes a caller icon and honors the kit's root label", () => {
    render(
      <UiKitProvider
        strings={{ editor: { root: "Workspace", breadcrumbLabel: "Pfad" } }}
      >
        <MonacoBreadcrumbs
          path="a/b.ts"
          pathIcon={<span data-testid="theme-icon" />}
        />
      </UiKitProvider>,
    );
    expect(document.querySelector('[aria-label="Pfad"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="theme-icon"]')).not.toBeNull();
    expect(
      document.querySelector('[data-slot="monaco-breadcrumbs-item"]')
        ?.textContent,
    ).toBe("Workspace");
  });
});

const SYMBOLS = [
  {
    id: "theme",
    name: "ThemeService",
    children: [
      {
        id: "render",
        name: "render",
        children: [{ id: "paint", name: "paint" }],
      },
      { id: "mount", name: "mount" },
    ],
  },
  { id: "main", name: "main" },
];

describe("MonacoBreadcrumbs navigation menus", () => {
  it("opens a path level's siblings and navigates to the pick", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const siblings = vi.fn((path: string) =>
      path === ""
        ? [
            { path: "src", name: "src", folder: true },
            { path: "README.md", name: "README.md" },
          ]
        : [
            {
              path: "packages/ui/src",
              name: "src",
              folder: true,
              current: true,
            },
            { path: "packages/ui/package.json", name: "package.json" },
          ],
    );
    render(
      <MonacoBreadcrumbs
        path="packages/ui/src/index.ts"
        onNavigate={onNavigate}
        siblings={siblings}
      />,
    );

    // A crumb opens its siblings — the entries of the folder that contains
    // it — instead of navigating outright.
    await user.click(screen.getByRole("button", { name: "ui" }));
    expect(onNavigate).not.toHaveBeenCalled();
    const menu = await screen.findByRole("menu");
    expect(siblings).toHaveBeenLastCalledWith("packages");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((node) => node.textContent),
    ).toEqual(["src", "package.json"]);
    // The level's current entry carries the check glyph.
    expect(
      within(menu)
        .getAllByRole("menuitem")[0]
        .querySelector('use[href="#kit-check"]'),
    ).not.toBeNull();

    await user.click(
      within(menu).getByRole("menuitem", { name: "package.json" }),
    );
    expect(onNavigate).toHaveBeenCalledWith("packages/ui/package.json");
  });

  it("opens a file's siblings from its own crumb", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const siblings = vi.fn(
      (path: string) =>
        ({
          "": [
            { path: "src", name: "src", folder: true },
            { path: "package.json", name: "package.json" },
          ],
          src: [
            { path: "src/theme", name: "theme", folder: true },
            { path: "src/main.ts", name: "main.ts" },
          ],
          "src/theme": [
            { path: "src/theme/service.ts", name: "service.ts", current: true },
            { path: "src/theme/tokens.ts", name: "tokens.ts" },
          ],
        })[path] ?? [],
    );
    render(
      <MonacoBreadcrumbs
        path="src/theme/service.ts"
        onNavigate={onNavigate}
        siblings={siblings}
      />,
    );

    // A folder crumb lists the folder's own level, not its children.
    await user.click(screen.getByRole("button", { name: "theme" }));
    let menu = await screen.findByRole("menu");
    expect(siblings).toHaveBeenLastCalledWith("src");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((node) => node.textContent),
    ).toEqual(["theme", "main.ts"]);
    // The crumb itself is the current entry at its own level.
    expect(
      within(menu)
        .getByRole("menuitem", { name: "theme" })
        .querySelector('use[href="#kit-check"]'),
    ).not.toBeNull();
    await user.keyboard("{Escape}");

    // The file crumb lists the file's siblings, so it is never a dead click.
    await user.click(screen.getByRole("button", { name: "service.ts" }));
    menu = await screen.findByRole("menu");
    expect(siblings).toHaveBeenLastCalledWith("src/theme");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((node) => node.textContent),
    ).toEqual(["service.ts", "tokens.ts"]);
    await user.click(within(menu).getByRole("menuitem", { name: "tokens.ts" }));
    expect(onNavigate).toHaveBeenCalledWith("src/theme/tokens.ts");
  });

  it("opens a folder inside the menu instead of navigating to it", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const siblings = (path: string) =>
      ({
        "": [
          { path: "src", name: "src", folder: true },
          { path: "package.json", name: "package.json" },
        ],
        src: [
          { path: "src/theme", name: "theme", folder: true },
          { path: "src/main.ts", name: "main.ts" },
        ],
        "src/theme": [
          { path: "src/theme/service.ts", name: "service.ts", current: true },
          { path: "src/theme/tokens.ts", name: "tokens.ts" },
        ],
      })[path] ?? [];

    render(
      <MonacoBreadcrumbs
        path="src/theme/service.ts"
        onNavigate={onNavigate}
        siblings={siblings}
      />,
    );
    await user.click(screen.getByRole("button", { name: "theme" }));
    const level = await screen.findByRole("menu");
    const folder = within(level).getByRole("menuitem", { name: "theme" });

    // A folder is somewhere to go next, not a path to open as a file.
    await user.hover(folder);
    const tokens = await screen.findByRole("menuitem", { name: "tokens.ts" });
    expect(onNavigate).not.toHaveBeenCalled();

    fireEvent.click(tokens);
    expect(onNavigate).toHaveBeenCalledWith("src/theme/tokens.ts");
  });

  it("names an empty level instead of opening a blank menu", async () => {
    const user = userEvent.setup();
    render(
      <MonacoBreadcrumbs
        path="src/main.rs"
        onNavigate={vi.fn()}
        siblings={() => []}
      />,
    );
    await user.click(screen.getByRole("button", { name: "main.rs" }));
    expect(await screen.findByText("Empty folder")).not.toBeNull();
  });

  it("loads an asynchronous level with a loading row", async () => {
    const user = userEvent.setup();
    let resolveSiblings: (entries: { path: string; name: string }[]) => void =
      () => {};
    const pending = new Promise<{ path: string; name: string }[]>((resolve) => {
      resolveSiblings = resolve;
    });
    const onNavigate = vi.fn();
    render(
      <MonacoBreadcrumbs
        path="src/main.rs"
        onNavigate={onNavigate}
        siblings={() => pending}
      />,
    );

    await user.click(screen.getByRole("button", { name: "src" }));
    expect(await screen.findByText("Loading…")).not.toBeNull();

    await act(async () =>
      resolveSiblings([{ path: "src/lib.rs", name: "lib.rs" }]),
    );
    await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
    await user.click(await screen.findByRole("menuitem", { name: "lib.rs" }));
    expect(onNavigate).toHaveBeenCalledWith("src/lib.rs");
  });

  it("keeps direct navigation when no siblings resolver is given", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    render(<MonacoBreadcrumbs path="src/main.rs" onNavigate={onNavigate} />);
    await user.click(screen.getByRole("button", { name: "src" }));
    expect(onNavigate).toHaveBeenCalledWith("src");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("appends the symbol trail and makes its last crumb the current one", () => {
    const { container } = render(
      <MonacoBreadcrumbs
        path="src/theme.rs"
        symbols={SYMBOLS}
        activeSymbolIds={["theme", "render"]}
      />,
    );
    expect(
      [
        ...container.querySelectorAll(
          '[data-slot="monaco-breadcrumbs-symbol"]',
        ),
      ].map((node) => node.textContent),
    ).toEqual(["ThemeService", "render"]);
    // Root, src, theme.rs, ThemeService, render -> four chevrons.
    expect(
      container.querySelectorAll('[data-slot="monaco-breadcrumbs-separator"]'),
    ).toHaveLength(4);
    const current = container.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0].getAttribute("data-slot")).toBe(
      "monaco-breadcrumbs-symbol",
    );
    expect(current[0].textContent).toBe("render");
  });

  it("ends the symbol trail at the last id it can find", () => {
    const { container } = render(
      <MonacoBreadcrumbs
        path="src/theme.rs"
        symbols={SYMBOLS}
        activeSymbolIds={["theme", "gone", "render"]}
      />,
    );
    expect(
      [
        ...container.querySelectorAll(
          '[data-slot="monaco-breadcrumbs-symbol"]',
        ),
      ].map((node) => node.textContent),
    ).toEqual(["ThemeService"]);
  });

  it("offers same-level symbols and everything below, then reveals the pick", async () => {
    const user = userEvent.setup();
    const onSymbolNavigate = vi.fn();
    render(
      <MonacoBreadcrumbs
        path="src/theme.rs"
        symbols={SYMBOLS}
        activeSymbolIds={["theme", "render"]}
        onSymbolNavigate={onSymbolNavigate}
      />,
    );

    await user.click(screen.getByRole("button", { name: "ThemeService" }));
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((node) => node.textContent),
    ).toEqual(["ThemeService", "render", "paint", "mount", "main"]);
    // Descendants indent, so parent and members stay distinguishable.
    expect(
      within(menu).getAllByRole("menuitem")[1].getAttribute("style"),
    ).toContain("padding-inline-start: 20px");
    await user.click(within(menu).getByRole("menuitem", { name: "paint" }));
    expect(onSymbolNavigate).toHaveBeenCalledWith("paint");
  });

  it("marks every active symbol in the menu", async () => {
    const user = userEvent.setup();
    render(
      <MonacoBreadcrumbs
        path="src/theme.rs"
        symbols={SYMBOLS}
        activeSymbolIds={["theme", "render"]}
        onSymbolNavigate={() => {}}
      />,
    );
    await user.click(screen.getByRole("button", { name: "ThemeService" }));
    const menu = await screen.findByRole("menu");
    const checked = [...menu.querySelectorAll('use[href="#kit-check"]')];
    expect(
      checked.map((node) => node.closest('[role="menuitem"]')?.textContent),
    ).toEqual(["ThemeService", "render"]);
  });

  it("keeps symbols static when the caller cannot reveal them", () => {
    const { container } = render(
      <MonacoBreadcrumbs
        path="src/theme.rs"
        symbols={SYMBOLS}
        activeSymbolIds={["theme"]}
      />,
    );
    expect(
      container.querySelector('[data-slot="monaco-breadcrumbs-symbol"]')
        ?.tagName,
    ).toBe("SPAN");
  });
});
