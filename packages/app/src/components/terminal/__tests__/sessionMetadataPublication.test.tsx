import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  __resetActiveSessionForTests,
  activeSessionApi,
} from "../../../dock/controller/ActiveSessionController";
import { SessionTerminal } from "../index";
import type { SessionMetadata } from "../xterm/protocol/types";

// Same seam as terminalTheme.test.tsx: a fake xterm that records the callbacks
// the app installs, so a test can deliver wire frames without a terminal.
const h = vi.hoisted(() => {
  class FakeXterm {
    static instances: FakeXterm[] = [];
    setSessionMetadataCallback = vi.fn();
    setStatusBarCallback = vi.fn();
    setNavigatorCallback = vi.fn();
    setFindStateListener = vi.fn();
    updateTerminalPreferences = vi.fn();
    refreshToken = vi.fn().mockResolvedValue(undefined);
    open = vi.fn();
    connect = vi.fn();
    dispose = vi.fn();
    constructor() {
      FakeXterm.instances.push(this);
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
    localEcho: true,
    localEchoTimeoutMs: 200,
  },
  termOptions: { fontSize: 13 },
  flowControl: { limit: 1000, highWater: 10, lowWater: 4 },
} as const;

function metadata(
  cwd: string,
  overrides: Partial<SessionMetadata> = {},
): Readonly<SessionMetadata> {
  return {
    cwd,
    git_branch: null,
    git_commit: null,
    shell: "zsh",
    ...overrides,
  };
}

function deliver(
  instanceIndex: number,
  frame: Readonly<SessionMetadata>,
): void {
  const callback = h.FakeXterm.instances[instanceIndex]
    ?.setSessionMetadataCallback.mock.calls[0]?.[0] as
    | ((metadata: Readonly<SessionMetadata>) => void)
    | undefined;
  if (!callback) throw new Error("no session-metadata callback installed");
  act(() => callback(frame));
}

beforeEach(() => {
  __resetActiveSessionForTests();
  h.FakeXterm.instances.length = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockImplementation(() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("terminal cwd publication", () => {
  test("a server metadata frame lands in the shared store under the terminal's session", () => {
    render(<SessionTerminal {...PROPS} sessionId="s1" />);

    deliver(
      0,
      metadata("/workspace/src", {
        git_branch: "dev-2",
        git_commit: "abc123",
      }),
    );

    expect(activeSessionApi.cwdBySession.get("s1")).toBe("/workspace/src");
    expect(activeSessionApi.metaBySession.get("s1")?.git_branch).toBe("dev-2");
    expect(activeSessionApi.metaBySession.get("s1")?.git_commit).toBe("abc123");
  });

  test("interleaved updates from two terminals stay keyed by session", () => {
    render(
      <>
        <SessionTerminal {...PROPS} id="terminal-s1" sessionId="s1" />
        <SessionTerminal {...PROPS} id="terminal-s2" sessionId="s2" />
      </>,
    );
    act(() => activeSessionApi.activateSession("s1"));

    deliver(0, metadata("/workspace/src"));
    deliver(1, metadata("/workspace/docs"));
    deliver(0, metadata("/workspace/src/nested"));

    expect(activeSessionApi.cwdBySession.get("s1")).toBe(
      "/workspace/src/nested",
    );
    expect(activeSessionApi.cwdBySession.get("s2")).toBe("/workspace/docs");
    // The active session is untouched by the other terminal's frames.
    expect(activeSessionApi.activeSessionId).toBe("s1");
  });

  test("a metadata frame with a null cwd leaves the last cwd in place", () => {
    render(<SessionTerminal {...PROPS} sessionId="s1" />);

    deliver(0, metadata("/workspace/src"));
    deliver(0, { ...metadata("/workspace/src"), cwd: null });

    expect(activeSessionApi.cwdBySession.get("s1")).toBe("/workspace/src");
  });
});
