// Dock zone drop overlay (change extract-dock-layout-into-ui-kit): one target
// per caller-measured rect over a scrim, the hovered target highlighted, the
// chip following the pointer through its own transform write, and nothing when
// no drag is active.
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DockZoneDropOverlay } from "../src/surfaces/dock/dock-zone-drop-overlay";

const rect = { left: 10, top: 20, width: 100, height: 200 };

describe("DockZoneDropOverlay", () => {
  it("renders one target per measured rect over the scrim", () => {
    render(
      <DockZoneDropOverlay
        drag={{
          label: "Files",
          targets: {
            "left-rail": rect,
            right: { left: 500, top: 20, width: 0, height: 200 },
            bottom: { left: 10, top: 300, width: 100, height: 200 },
            center: null,
            float: { left: 120, top: 180, width: 240, height: 90 },
          },
        }}
        hovered={null}
      />,
    );

    expect(
      document.querySelector('[data-zone-drop-target="left-rail"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-zone-drop-target="bottom"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-zone-drop-target="float"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-zone-drop-target="float"]')!.className,
    ).toContain("ttyd-zone-drop__target--float");
    // Degenerate and absent rects render no target.
    expect(
      document.querySelector('[data-zone-drop-target="right"]'),
    ).toBeNull();
    expect(
      document.querySelector('[data-zone-drop-target="center"]'),
    ).toBeNull();
    // the rail, bottom, and the float card; the degenerate/absent ones render none.
    expect(document.querySelectorAll("[data-zone-drop-target]")).toHaveLength(
      3,
    );
    expect(document.querySelector(".ttyd-zone-drop__scrim")).not.toBeNull();
  });

  it("highlights only the hovered target", () => {
    render(
      <DockZoneDropOverlay
        drag={{
          label: "Files",
          targets: { "left-rail": rect, right: rect, bottom: rect },
        }}
        hovered="right"
      />,
    );

    expect(
      document.querySelector('[data-zone-drop-target="right"]')!.className,
    ).toContain("ttyd-zone-drop__target--active");
    expect(
      document.querySelector('[data-zone-drop-target="left-rail"]')!.className,
    ).not.toContain("--active");
    expect(
      document.querySelector('[data-zone-drop-target="bottom"]')!.className,
    ).not.toContain("--active");
  });

  it("highlights the float card like any target", () => {
    render(
      <DockZoneDropOverlay
        drag={{
          label: "Files",
          targets: { "left-rail": rect, float: rect },
        }}
        hovered="float"
      />,
    );

    const float = document.querySelector('[data-zone-drop-target="float"]')!;
    expect(float.className).toContain("ttyd-zone-drop__target--active");
    expect(float.textContent).toBe("Floating zone");
    expect(
      document.querySelector('[data-zone-drop-target="left-rail"]')!.className,
    ).not.toContain("--active");
  });

  it("renders nothing when no drag is active", () => {
    render(<DockZoneDropOverlay drag={null} hovered={null} />);
    expect(document.querySelector("[data-zone-drop]")).toBeNull();
  });

  it("the chip follows the pointer by writing its own transform", () => {
    render(
      <DockZoneDropOverlay
        drag={{ label: "Files", targets: { "left-rail": rect } }}
        hovered={null}
      />,
    );
    const chip = document.querySelector(".ttyd-zone-drop__chip") as HTMLElement;
    expect(chip.style.transform).toBe("");

    // Written directly on the node, offset from the pointer by 12px.
    window.dispatchEvent(
      new PointerEvent("pointermove", { clientX: 100, clientY: 200 }),
    );
    expect(chip.style.transform).toBe("translate(112px, 212px)");

    window.dispatchEvent(
      new PointerEvent("pointermove", { clientX: 5, clientY: 9 }),
    );
    expect(chip.style.transform).toBe("translate(17px, 21px)");
  });
});
