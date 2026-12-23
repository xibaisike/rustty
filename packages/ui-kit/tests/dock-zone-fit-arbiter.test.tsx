// Dock fit arbiter (change extract-dock-layout-into-ui-kit): the headless
// arbiter folds the sessions bar first, displaces the side zone when folding
// is not enough, and restores each piece in the order it gave way, all
// through callbacks and rendering nothing.
import { act, render } from "@testing-library/react";
import { useCallback, useState } from "react";
import { describe, expect, test } from "vitest";
import { DockZoneFitArbiter } from "../src/surfaces/dock/dock-zone-fit-arbiter";
import type { DockZoneFitSnapshot } from "../src/surfaces/dock/types";

/** Mutable test seam: the arbiter's `measure`/`observeRow` read and drive this. */
interface Harness {
  rightOpen: boolean;
  sessionsOpen: boolean;
  rowWidth: number;
  sizes: { right: number; sessions: number };
  folds: string[];
  unfolds: string[];
  closes: string[];
  toggles: string[];
  setRightOpen: (value: boolean) => void;
  setSessionsOpen: (value: boolean) => void;
  fireResize: () => void;
}

function createHarness(initial: {
  rightOpen?: boolean;
  sessionsOpen?: boolean;
  rowWidth: number;
  rightSize?: number;
  sessionsWidth?: number;
}): Harness {
  return {
    rightOpen: initial.rightOpen ?? false,
    sessionsOpen: initial.sessionsOpen ?? true,
    rowWidth: initial.rowWidth,
    sizes: {
      right: initial.rightSize ?? 540,
      sessions: initial.sessionsWidth ?? 240,
    },
    folds: [],
    unfolds: [],
    closes: [],
    toggles: [],
    setRightOpen: () => {},
    setSessionsOpen: () => {},
    fireResize: () => {},
  };
}

/** The shell's wiring, stateful: arbiter callbacks flow back into state. */
function HarnessHost({ state }: { state: Harness }) {
  const [rightOpen, setRightOpen] = useState(state.rightOpen);
  const [sessionsOpen, setSessionsOpen] = useState(state.sessionsOpen);

  state.rightOpen = rightOpen;
  state.sessionsOpen = sessionsOpen;
  state.setRightOpen = setRightOpen;
  state.setSessionsOpen = setSessionsOpen;

  const measure = useCallback(
    (): DockZoneFitSnapshot => ({
      rowWidth: state.rowWidth,
      rightWidth: state.rightOpen ? state.sizes.right : 0,
      rightRememberedWidth: state.sizes.right,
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
      onCloseZone={() => {
        state.closes.push("right");
        setRightOpen(false);
      }}
      onToggleZone={() => {
        state.toggles.push("right");
        setRightOpen(true);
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
    const state = createHarness({ rowWidth: 900, sessionsOpen: true });
    render(<HarnessHost state={state} />);
    expect(state.folds).toHaveLength(0);

    act(() => state.setRightOpen(true));

    expect(state.folds).toEqual(["sessions"]);
    expect(state.closes).toHaveLength(0);
    expect(state.rightOpen).toBe(true);
    expect(state.sessionsOpen).toBe(false);
  });

  test("with the sessions bar already folded, the side zone gives way", () => {
    const state = createHarness({ rowWidth: 600, sessionsOpen: false });
    render(<HarnessHost state={state} />);

    act(() => state.setRightOpen(true));

    expect(state.closes).toEqual(["right"]);
    expect(state.folds).toHaveLength(0);
    expect(state.rightOpen).toBe(false);
  });

  test("the sessions bar returns when the zone that folded it closes", () => {
    const state = createHarness({ rowWidth: 900, sessionsOpen: true });
    render(<HarnessHost state={state} />);
    act(() => state.setRightOpen(true));
    expect(state.folds).toEqual(["sessions"]);

    act(() => state.setRightOpen(false));

    expect(state.unfolds).toEqual(["sessions"]);
    expect(state.sessionsOpen).toBe(true);
    expect(state.rightOpen).toBe(false);
  });

  test("narrowing closes the side zone; widening reopens it", () => {
    const state = createHarness({ rowWidth: 1000, sessionsOpen: false });
    render(<HarnessHost state={state} />);
    act(() => state.setRightOpen(true));
    expect(state.rightOpen).toBe(true);

    resizeTo(state, 600);
    expect(state.closes).toEqual(["right"]);
    expect(state.rightOpen).toBe(false);

    resizeTo(state, 1000);
    expect(state.toggles).toEqual(["right"]);
    expect(state.rightOpen).toBe(true);
  });

  test("pieces return in order: the sessions bar first, then the displaced zone", () => {
    // 700px row: the zone needs the sessions bar gone AND its own displacement.
    const state = createHarness({
      rowWidth: 700,
      sessionsOpen: true,
      rightOpen: true,
    });
    render(<HarnessHost state={state} />);
    resizeTo(state, 600);
    expect(state.folds).toEqual(["sessions"]);
    expect(state.closes).toEqual(["right"]);
    expect(state.sessionsOpen).toBe(false);
    expect(state.rightOpen).toBe(false);

    // 900px: the bar fits back, but the displaced zone does not yet.
    resizeTo(state, 900);
    expect(state.unfolds).toEqual(["sessions"]);
    expect(state.toggles).toHaveLength(0);
    expect(state.sessionsOpen).toBe(true);
    expect(state.rightOpen).toBe(false);

    // 1000px: the displaced zone fits back.
    resizeTo(state, 1000);
    expect(state.toggles).toEqual(["right"]);
    expect(state.rightOpen).toBe(true);
  });

  test("renders nothing of its own", () => {
    const state = createHarness({ rowWidth: 1600, sessionsOpen: true });
    const { container } = render(<HarnessHost state={state} />);
    expect(container).toBeEmptyDOMElement();
  });
});
