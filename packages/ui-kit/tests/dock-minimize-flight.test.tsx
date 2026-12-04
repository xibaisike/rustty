// The minimize flight: a ghost of the card flies into the bottom bar's pill.
// jsdom has neither layout nor WAAPI, so the harness supplies a measured card
// and pill rect and a recording `animate`, then drives the flight's lifecycle
// the way the browser would: poll for the pill, launch, land, and restore.
import { act, fireEvent, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DockFloatingBar } from "../src/surfaces/dock/dock-floating-bar";
import { DockZoneFrame } from "../src/surfaces/dock/dock-zone-frame";

const CARD_RECT = { left: 100, top: 80, width: 400, height: 300 };
const PILL_RECT = { left: 600, top: 700, width: 100, height: 28 };

interface RecordedAnimation {
  keyframes: Keyframe[];
  cancel: ReturnType<typeof vi.fn>;
  onfinish: (() => void) | null;
}

let animations: RecordedAnimation[] = [];
let originalAnimate: typeof Element.prototype.animate;
let originalRect: typeof Element.prototype.getBoundingClientRect;
let originalMatchMedia: typeof window.matchMedia;

const rectOf = (partial: {
  left: number;
  top: number;
  width: number;
  height: number;
}): DOMRect =>
  ({
    ...partial,
    x: partial.left,
    y: partial.top,
    right: partial.left + partial.width,
    bottom: partial.top + partial.height,
    toJSON: () => ({}),
  }) as DOMRect;

beforeEach(() => {
  animations = [];
  originalAnimate = Element.prototype.animate;
  originalRect = Element.prototype.getBoundingClientRect;
  originalMatchMedia = window.matchMedia;

  Element.prototype.animate = function (
    this: Element,
    keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
  ) {
    const record: RecordedAnimation = {
      keyframes: keyframes as Keyframe[],
      cancel: vi.fn(),
      onfinish: null,
    };
    animations.push(record);
    return record as unknown as Animation;
  } as typeof Element.prototype.animate;

  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this.matches("[data-minimize-flight]")) return rectOf(CARD_RECT);
    if (this.matches("[data-zone-card]")) return rectOf(CARD_RECT);
    if (this.matches("[data-floating-pill]")) return rectOf(PILL_RECT);
    return rectOf({ left: 0, top: 0, width: 0, height: 0 });
  };
});

afterEach(() => {
  Element.prototype.animate = originalAnimate;
  Element.prototype.getBoundingClientRect = originalRect;
  window.matchMedia = originalMatchMedia;
  vi.restoreAllMocks();
});

const realCard = (container: HTMLElement) =>
  container.querySelector(
    "[data-floating-zone] [data-zone-card], [data-context-zone] [data-zone-card]",
  ) as HTMLElement;
const ghost = () =>
  document.querySelector("[data-minimize-flight]") as HTMLElement | null;
const flightAnimation = () =>
  animations.find((a) =>
    a.keyframes.some(
      (k) => typeof k.transform === "string" && k.transform.includes("scale"),
    ),
  );

function FloatingHarness() {
  const [minimized, setMinimized] = useState(false);
  return (
    <div className="ttyd-shell">
      <DockZoneFrame
        zone="right"
        variant="floating"
        open
        expanded={false}
        minimized={minimized}
        floatingRect={{ x: 100, y: 80, width: 400, height: 300 }}
        ariaLabel="Changes zone"
        name="Changes"
        onClose={() => {}}
        onToggleExpanded={() => {}}
        onMinimize={() => setMinimized(true)}
        onRectCommit={() => {}}
      />
      {minimized ? (
        <DockFloatingBar
          items={[{ key: "right", zone: "right" }]}
          onRestore={() => setMinimized(false)}
        />
      ) : null}
    </div>
  );
}

const minimizeButton = (container: HTMLElement) =>
  container.querySelector(
    '[data-floating-zone] [aria-label="Minimize panel"]',
  ) as HTMLButtonElement;

const settleFrames = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
};

describe("useMinimizeFlight", () => {
  it("flies a ghost of the card into the pill, then lands and cleans up", async () => {
    const { container } = render(<FloatingHarness />);
    const card = realCard(container);

    fireEvent.click(minimizeButton(container));
    // The ghost carries the card's image at once; the real card hides.
    expect(ghost()).not.toBeNull();
    expect(card.style.visibility).toBe("hidden");

    await settleFrames();
    const flight = flightAnimation();
    expect(flight).toBeDefined();
    const last = flight!.keyframes[flight!.keyframes.length - 1];
    // Morphs toward the pill's measured box.
    expect(last.transform).toContain("translate(500px, 620px)");
    expect(last.transform).toContain("scale(0.25");

    // Landing removes the ghost, gives the real card back, and pops the pill.
    const before = animations.length;
    act(() => flight!.onfinish?.());
    expect(ghost()).toBeNull();
    expect(card.style.visibility).toBe("");
    expect(animations.length).toBeGreaterThan(before);
  });

  it("restoring mid-flight cancels the ghost and brings the card back", async () => {
    const { container } = render(<FloatingHarness />);
    const card = realCard(container);

    fireEvent.click(minimizeButton(container));
    await settleFrames();
    const flight = flightAnimation();
    expect(ghost()).not.toBeNull();

    const pill = container.querySelector(
      '[data-floating-pill="right"]',
    ) as HTMLButtonElement;
    fireEvent.click(pill);
    expect(ghost()).toBeNull();
    expect(card.style.visibility).toBe("");
    expect(flight!.cancel).toHaveBeenCalled();
  });

  it("reduced motion keeps the plain fade: no ghost, no flight", async () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes("reduce"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;

    const { container } = render(<FloatingHarness />);
    const card = realCard(container);
    fireEvent.click(minimizeButton(container));
    await settleFrames();
    expect(ghost()).toBeNull();
    expect(card.style.visibility).toBe("");
    expect(flightAnimation()).toBeUndefined();
  });
});
