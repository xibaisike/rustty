import { act, cleanup, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { MovablePane } from "../components/surface/MovablePane";
import {
  type PaneHost,
  resetZoneHostsForTests,
  setZoneBody,
} from "../zone/zoneHosts";

/**
 * A child that records whether its component instance survived (state +
 * render count) and whose DOM nodes can be identified by reference.
 */
let renders = 0;

function Probe({
  onInput,
  onScroller,
}: {
  onInput: (node: HTMLInputElement | null) => void;
  onScroller: (node: HTMLDivElement | null) => void;
}) {
  const [kept] = useState(() => ({ marker: ++renders }));
  return (
    <div>
      <input
        ref={(node) => {
          onInput(node);
        }}
        defaultValue={`probe-${kept.marker}`}
        aria-label="pane input"
      />
      <div
        ref={(node) => {
          onScroller(node);
        }}
        aria-label="pane scroller"
        style={{ overflow: "auto" }}
      />
    </div>
  );
}

function hosts(): Record<PaneHost, HTMLDivElement> {
  return {
    left: document.createElement("div"),
    right: document.createElement("div"),
    bottom: document.createElement("div"),
    center: document.createElement("div"),
    float: document.createElement("div"),
  };
}

describe("MovablePane", () => {
  let frames: Record<PaneHost, HTMLDivElement>;
  let input: HTMLInputElement | null = null;
  let scroller: HTMLDivElement | null = null;

  const track = {
    onInput: (node: HTMLInputElement | null) => {
      input = node;
    },
    onScroller: (node: HTMLDivElement | null) => {
      scroller = node;
    },
  };

  beforeEach(() => {
    renders = 0;
    resetZoneHostsForTests();
    frames = hosts();
    for (const host of Object.keys(frames) as PaneHost[]) {
      document.body.appendChild(frames[host]);
    }
  });

  afterEach(() => {
    cleanup();
    resetZoneHostsForTests();
    document.body.replaceChildren();
  });

  test("mounts its content into the registered body of its host", () => {
    setZoneBody("right", frames.right);
    render(
      <MovablePane host="right">
        <Probe {...track} />
      </MovablePane>,
    );
    expect(input).not.toBeNull();
    expect(frames.right.contains(input)).toBe(true);
    expect(input?.value).toBe("probe-1");
  });

  test("moves the same DOM subtree when the host changes, keeping state", () => {
    setZoneBody("right", frames.right);
    setZoneBody("left", frames.left);
    const { rerender } = render(
      <MovablePane host="right">
        <Probe {...track} />
      </MovablePane>,
    );
    const firstInput = input;
    const firstScroller = scroller;
    expect(firstInput).not.toBeNull();
    expect(firstScroller).not.toBeNull();

    // Dirty the DOM state a remount would lose: an edited input, a scroll
    // offset, and focus inside the pane.
    firstInput!.value = "edited";
    firstScroller!.scrollTop = 123;
    firstInput!.focus();
    expect(document.activeElement).toBe(firstInput);

    rerender(
      <MovablePane host="left">
        <Probe {...track} />
      </MovablePane>,
    );

    // Same nodes, now in the other host; the old host is left empty.
    expect(input).toBe(firstInput);
    expect(scroller).toBe(firstScroller);
    expect(frames.left.contains(firstInput)).toBe(true);
    expect(frames.right.contains(firstInput)).toBe(false);
    // Same component instance: state kept, no second mount render.
    expect(firstInput!.value).toBe("edited");
    expect(firstScroller!.scrollTop).toBe(123);
    expect(renders).toBe(1);
    // The appendChild fallback path keeps the focus on the pane's input
    // (jsdom has no moveBefore; the fallback refocuses explicitly).
    expect(document.activeElement).toBe(firstInput);
  });

  test("a missing host keeps the pane detached until one registers", () => {
    const pane = (
      <MovablePane host="center">
        <Probe {...track} />
      </MovablePane>
    );
    const { rerender } = render(pane);
    // No center host registered: content stays out of the document.
    expect(input).not.toBeNull();
    expect(document.contains(input)).toBe(false);

    // Registering the host attaches the same subtree, no remount.
    setZoneBody("center", frames.center);
    act(() => {
      rerender(pane);
    });
    expect(frames.center.contains(input)).toBe(true);
    expect(renders).toBe(1);

    // Unregistering detaches cleanly: the element leaves every host.
    setZoneBody("center", null);
    act(() => {
      rerender(pane);
    });
    expect(document.contains(input)).toBe(false);
    expect(frames.center.childElementCount).toBe(0);
  });

  test("unmounting removes the pane element from its host", () => {
    setZoneBody("bottom", frames.bottom);
    const view = render(
      <MovablePane host="bottom">
        <Probe {...track} />
      </MovablePane>,
    );
    expect(frames.bottom.contains(input)).toBe(true);
    view.unmount();
    expect(frames.bottom.childElementCount).toBe(0);
    expect(document.contains(input)).toBe(false);
  });
});
