import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { openSurface } from "../controller/SurfaceZonesController";
import {
  __resetVimSessionsForTests,
  dropTerminalSession,
  openVimFile,
  vimSessionForPath,
} from "../sessionActions";

vi.mock("../controller/SurfaceZonesController", () => ({
  closeInstance: vi.fn(),
  openSurface: vi.fn(),
}));

vi.mock("../controller/ActiveSessionController", () => ({
  activeSessionApi: { activateSession: vi.fn() },
}));

interface Reply {
  status: number;
}

let replies: Reply[] = [];
const fetchMock = vi.fn(async () => {
  const reply = replies.shift() ?? { status: 201 };
  return {
    ok: reply.status >= 200 && reply.status < 300,
    status: reply.status,
  };
});

function postedNames(): string[] {
  return fetchMock.mock.calls.map((call) => {
    const body = JSON.parse(
      (call as unknown as [string, { body: string }])[1].body,
    ) as { name: string; path?: string };
    return body.name;
  });
}

describe("vim sessions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    replies = [];
    __resetVimSessionsForTests();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("opening the same file twice reuses one session", async () => {
    const first = await openVimFile("src/tool.py", "right");
    const second = await openVimFile("src/tool.py", "bottom");

    expect(first).toBe(second);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vimSessionForPath("src/tool.py")).toBe(first);
    expect(openSurface).toHaveBeenCalledTimes(2);
  });

  test("posts the editor kind and path, never argv", async () => {
    await openVimFile("src/tool.py", "right");
    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { body: string },
    ];
    const body = JSON.parse(init.body) as Record<string, unknown>;
    expect(body).toMatchObject({ editor: "vim", path: "src/tool.py" });
    expect(body).not.toHaveProperty("argv");
    expect(body).not.toHaveProperty("command");
  });

  test("a taken name is retried under a new one instead of adopted", async () => {
    replies = [{ status: 409 }, { status: 201 }];
    const name = await openVimFile("src/tool.py", "right");

    expect(postedNames()).toHaveLength(2);
    const [first, second] = postedNames();
    expect(second).not.toBe(first);
    expect(second.endsWith("-1")).toBe(true);
    expect(name).toBe(second);
    expect(vimSessionForPath("src/tool.py")).toBe(second);
  });

  test("a rejected request creates nothing and opens nothing", async () => {
    replies = [{ status: 400 }];
    const name = await openVimFile("src/tool.py", "right");

    expect(name).toBeNull();
    expect(vimSessionForPath("src/tool.py")).toBeNull();
    expect(openSurface).not.toHaveBeenCalled();
  });

  test("closing the tab forgets the path so the next open starts fresh", async () => {
    const name = await openVimFile("src/tool.py", "right");
    expect(name).not.toBeNull();
    dropTerminalSession(name as string);
    expect(vimSessionForPath("src/tool.py")).toBeNull();
  });

  test("the mapping survives a reload of the same page session", async () => {
    const name = await openVimFile("src/tool.py", "right");
    // Simulate a reload: drop the in-memory cache, keep sessionStorage.
    const stored = sessionStorage.getItem("ttyd-vim-sessions");
    expect(stored).not.toBeNull();
    __resetVimSessionsForTests();
    sessionStorage.setItem("ttyd-vim-sessions", stored as string);

    const again = await openVimFile("src/tool.py", "right");
    expect(again).toBe(name);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
