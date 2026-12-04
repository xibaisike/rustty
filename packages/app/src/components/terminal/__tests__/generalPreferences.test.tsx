import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  __resetGeneralForTests,
  defaultGeneralPreferences,
  setGeneralPreference,
} from "../../../settings/general/store";
import { ThemedTerminal } from "../index";

const h = vi.hoisted(() => {
  class FakeXterm {
    static instances: Array<{
      options: { termOptions: Record<string, unknown> };
      updateTerminalPreferences: ReturnType<typeof vi.fn>;
      dispose: ReturnType<typeof vi.fn>;
    }> = [];
    options: { termOptions: Record<string, unknown> };
    updateTerminalPreferences = vi.fn();
    setTheme = vi.fn();
    dispose = vi.fn();
    open = vi.fn();
    connect = vi.fn();
    sendData = vi.fn();
    sendFile = vi.fn();
    setStatusBarCallback = vi.fn();
    setSessionMetadataCallback = vi.fn();
    setNavigatorCallback = vi.fn();
    setFindStateListener = vi.fn();
    refreshToken = vi.fn().mockResolvedValue(undefined);
    constructor(options: { termOptions: Record<string, unknown> }) {
      this.options = options;
      FakeXterm.instances.push(this as never);
    }
  }
  return { FakeXterm };
});

vi.mock("../xterm", () => ({ Xterm: h.FakeXterm }));

const PROPS = {
  id: "terminal-container",
  wsUrl: "ws://localhost/ws",
  tokenUrl: "/token",
  clientOptions: {
    rendererType: "dom",
    disableLeaveAlert: false,
    disableResizeOverlay: false,
    enableZmodem: false,
    enableTrzsz: false,
    enableSixel: false,
    closeOnDisconnect: false,
    isWindows: false,
    unicodeVersion: "11",
    trzszDragInitTimeout: 300,
  },
  termOptions: { fontSize: 13 },
  flowControl: { limit: 1000, highWater: 10, lowWater: 4 },
} as const;

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockImplementation(() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  window.localStorage.clear();
  h.FakeXterm.instances.length = 0;
  __resetGeneralForTests();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("General preferences wiring", () => {
  test("mounts with the documented defaults overlaid on termOptions", () => {
    render(<ThemedTerminal {...PROPS} />);

    const terminal = h.FakeXterm.instances[0];
    expect(terminal.options.termOptions).toEqual(
      expect.objectContaining(defaultGeneralPreferences()),
    );
  });

  test("a terminal created after a change mounts with the stored value", () => {
    act(() => {
      setGeneralPreference("fontSize", 18);
    });

    render(<ThemedTerminal {...PROPS} />);

    expect(h.FakeXterm.instances[0].options.termOptions.fontSize).toBe(18);
  });

  test("a store change updates the open terminal in place", () => {
    render(<ThemedTerminal {...PROPS} />);
    const terminal = h.FakeXterm.instances[0];
    expect(terminal.updateTerminalPreferences).not.toHaveBeenCalled();

    act(() => {
      setGeneralPreference("cursorStyle", "bar");
    });

    expect(terminal.updateTerminalPreferences).toHaveBeenCalledTimes(1);
    const [prev, next] = terminal.updateTerminalPreferences.mock.calls[0];
    expect(prev.cursorStyle).toBe("block");
    expect(next.cursorStyle).toBe("bar");
    // Updated in place: one construction, no dispose.
    expect(h.FakeXterm.instances).toHaveLength(1);
    expect(terminal.dispose).not.toHaveBeenCalled();
  });
});
