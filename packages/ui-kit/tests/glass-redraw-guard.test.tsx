// Ported from openchamber/packages/ui/src/components/ui/glass-redraw-guard.test.tsx
// (bun:test + happy-dom -> vitest + jsdom): the full-viewport glass layer is
// mounted only while at least one popup is open.
import { render } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { GlassRedrawGuard } from "../src/components/glass-redraw-guard";

const guarded = () => document.documentElement.hasAttribute("data-glass-redraw-guard");

describe("GlassRedrawGuard", () => {
  test("holds the attribute until the last open popup closes", () => {
    expect(guarded()).toBe(false);

    const menuOnly = render(
      <>
        <GlassRedrawGuard />
      </>,
    );
    expect(guarded()).toBe(true);

    const both = render(
      <>
        <GlassRedrawGuard />
        <GlassRedrawGuard />
      </>,
    );
    expect(guarded()).toBe(true);

    // The tooltip closed beside the still-open menu: the layer stays.
    both.unmount();
    expect(guarded()).toBe(true);

    menuOnly.unmount();
    expect(guarded()).toBe(false);
  });
});
