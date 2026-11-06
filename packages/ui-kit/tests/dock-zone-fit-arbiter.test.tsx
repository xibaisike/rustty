// Dock fit arbiter (change extract-dock-layout-into-ui-kit): the headless
// arbiter folds the sessions bar first, displaces the later-opened side zone
// when folding is not enough, and restores each piece in the order it gave
// way, all through callbacks and rendering nothing.
import { act, render } from "@testing-library/react";
import { useCallback, useState } from "react";
import { describe, expect, test } from "vitest";
import { DockZoneFitArbiter } from "../src/surfaces/dock/dock-zone-fit-arbiter";
import type { DockZoneFitSnapshot } from "../src/surfaces/dock/types";

type Side = "left" | "right";

/** Mutable test seam: the arbiter's `measure`/`observeRow` read and drive this. */
interface Harness {
  leftOpen: boolean;
  rightOpen: boolean;
  sessionsOpen: boolean;
  rowWidth: number;
  sizes: { left: number; right: number; sessions: number };
  folds: string[];
  unfolds: string[];
  closes: Side[];
  toggles: Side[];
  setLeftOpen: (value: boolean) => void;
  setRightOpen: (value: boolean) => void;
  setSessionsOpen: (value: boolean) => void;
  fireResize: () => void;
}

function createHarness(initial: {
  leftOpen?: boolean;
  rightOpen?: boolean;
  sessionsOpen?: boolean;
  rowWidth: number;
  leftSize?: number;
  rightSize?: number;
  sessionsWidth?: number;
}): Harness {
  return {
    leftOpen: initial.leftOpen ?? false,
    rightOpen: initial.rightOpen ?? false,
    sessionsOpen: initial.sessionsOpen ?? true,
    rowWidth: initial.rowWidth,
    sizes: {
      left: initial.leftSize ?? 360,
      right: initial.rightSize ?? 360,
      sessions: initial.sessionsWidth ?? 240,
    },
    folds: [],
    unfolds: [],
    closes: [],
    toggles: [],
    setLeftOpen: () => {},
    setRightOpen: () => {},
    setSessionsOpen: () => {},
    fireResize: () => {},
  };
}

/** The shell's wiring, stateful: arbiter callbacks flow back into state. */
function HarnessHost({ state }: { state: Harness }) {
  const [leftOpen, setLeftOpen] = useState(state.leftOpen);
  const [rightOpen, setRightOpen] = useState(state.rightOpen);
  const [sessionsOpen, setSessionsOpen] = useState(state.sessionsOpen);

  state.leftOpen = leftOpen;
  state.rightOpen = rightOpen;
  state.sessionsOpen = sessionsOpen;
  state.setLeftOpen = setLeftOpen;
  state.setRightOpen = setRightOpen;
  state.setSessionsOpen = setSessionsOpen;

  const measure = useCallback(
    (): DockZoneFitSnapshot => ({
      rowWidth: state.rowWidth,
      leftWidth: state.leftOpen ? state.sizes.left : 0,
      rightWidth: state.rightOpen ? state.sizes.right : 0,
      leftRememberedWidth: state.sizes.left,
      rightRememberedWidth: state.sizes.right,
      leftOpen: state.leftOpen,
      rightOpen: state.rightOpen,
    }),
    [state],
  );

  const observeRow = useCallback(
    (onResize: () => void) => {
      state.fireResize = onResize;
      return () => {
        state.fireResize = () => {};
      };
    },
    [state],
  );

  return (
    <DockZoneFitArbiter
      leftOpen={leftOpen}
      rightOpen={rightOpen}
      sessionsOpen={sessionsOpen}
      sessionsWidth={state.sizes.sessions}
      measure={measure}
      observeRow={observeRow}
      onFoldSessions={() => {
        state.folds.push("sessions");
        setSessionsOpen(false);
      }}
      onUnfoldSessions={() => {
        state.unfolds.push("sessions");
        setSessionsOpen(true);
      }}
      onCloseZone={(side) => {
        state.closes.push(side);
        (side === "left" ? setLeftOpen : setRightOpen)(false);
      }}
      onToggleZone={(side) => {
        state.toggles.push(side);
        (side === "left" ? setLeftOpen : setRightOpen)(true);
      }}
    />
  );
}

/** Drive a row resize through the arbiter's observe seam, as the DOM would. */
function resizeTo(state: Harness, width: number) {
  state.rowWidth = width;
  act(() => {
    state.fireResize();
  });
}

describe("DockZoneFitArbiter", () => {
  test("an opening side zone that starves the work area folds the sessions bar first", () => {
    const state = createHarness({ rowWidth: 1000, sessionsOpen: true, rightOpen: true });
    render(<HarnessHost state={state} />);
    expect(state.folds).toHaveLength(0);

    act(() => state.setLeftOpen(true));

    expect(state.folds).toEqual(["sessions"]);
    expect(state.closes).toHaveLength(0);
    expect(state.leftOpen).toBe(true);
    expect(state.rightOpen).toBe(true);
    expect(state.sessionsOpen).toBe(false);
  });

  test("with the sessions bar already folded, the opposite zone gives way", () => {
    const state = createHarness({ rowWidth: 1000, sessionsOpen: false, rightOpen: true });
    render(<HarnessHost state={state} />);

    act(() => state.setLeftOpen(true));

    expect(state.closes).toEqual(["right"]);
    expect(state.folds).toHaveLength(0);
    expect(state.leftOpen).toBe(true);
    expect(state.rightOpen).toBe(false);
  });

  test("the displaced zone reopens when the zone that displaced it closes", () => {
    const state = createHarness({ rowWidth: 1000, sessionsOpen: false, rightOpen: true });
    render(<HarnessHost state={state} />);
    act(() => state.setLeftOpen(true));
    expect(state.closes).toEqual(["right"]);

    act(() => state.setLeftOpen(false));

    expect(state.toggles).toEqual(["right"]);
    expect(state.rightOpen).toBe(true);
  });

  test("the sessions bar returns when the zone that folded it closes", () => {
    const state = createHarness({ rowWidth: 1000, sessionsOpen: true, rightOpen: true });
    render(<HarnessHost state={state} />);
    act(() => state.setLeftOpen(true));
    expect(state.folds).toEqual(["sessions"]);

    act(() => state.setLeftOpen(false));

    expect(state.unfolds).toEqual(["sessions"]);
    expect(state.sessionsOpen).toBe(true);
    expect(state.rightOpen).toBe(true);
  });

  test("narrowing closes the later-opened zone; widening reopens it", () => {
    const state = createHarness({ rowWidth: 1400, sessionsOpen: false, rightOpen: true });
    render(<HarnessHost state={state} />);
    act(() => state.setLeftOpen(true));
    expect(state.leftOpen).toBe(true);
    expect(state.rightOpen).toBe(true);

    resizeTo(state, 1000);
    expect(state.closes).toEqual(["left"]);
    expect(state.leftOpen).toBe(false);
    expect(state.rightOpen).toBe(true);

    resizeTo(state, 1400);
    expect(state.toggles).toEqual(["left"]);
    expect(state.leftOpen).toBe(true);
  });

  test("pieces return in order: the sessions bar first, then the displaced zone", () => {
    // 800px row: opening left needs the sessions bar gone AND the right zone closed.
    const state = createHarness({ rowWidth: 800, sessionsOpen: true, rightOpen: true });
    render(<HarnessHost state={state} />);
    act(() => state.setLeftOpen(true));
    expect(state.folds).toEqual(["sessions"]);
    expect(state.closes).toEqual(["right"]);
    expect(state.sessionsOpen).toBe(false);
    expect(state.rightOpen).toBe(false);
    expect(state.leftOpen).toBe(true);

    // 1050px: the bar fits back, but the displaced right zone does not yet.
    resizeTo(state, 1050);
    expect(state.unfolds).toEqual(["sessions"]);
    expect(state.toggles).toHaveLength(0);
    expect(state.sessionsOpen).toBe(true);
    expect(state.rightOpen).toBe(false);

    // 1200px: the displaced right zone fits back.
    resizeTo(state, 1200);
    expect(state.toggles).toEqual(["right"]);
    expect(state.rightOpen).toBe(true);
  });

  test("renders nothing of its own", () => {
    const state = createHarness({ rowWidth: 1600, sessionsOpen: true, rightOpen: true });
    const { container } = render(<HarnessHost state={state} />);
    expect(container).toBeEmptyDOMElement();
  });
});