import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useActiveSession } from "../../../dock/controller/ActiveSessionController";
import {
  resetInfoSectionRegistry,
  registerInfoSection,
  getInfoSections,
} from "../InfoSectionRegistry";
import { registerProcessPortSections } from "../registerProcessPortSections";
import {
  buildProcessTree,
  ProcessesSection,
  ProcessesSectionView,
} from "../ProcessesSection";
import type { ProcessRecord, ProcessSnapshot } from "../../../utils/processApi";
import type { SectionPresentationProps } from "../ProcessesSection";
import type { ProcessSnapshotView } from "../useProcessSnapshot";
import { registerInfoPanel } from "../registerInfoPanel";
import { InfoPanel } from "../InfoPanel";

// The Session section's repository watch is an EventSource hub; jsdom has none.
vi.mock("../../filesystem/WatchHub", () => ({
  WatchHub: class {
    start() {}
    close() {}
  },
}));

beforeEach(() => {
  vi.unstubAllGlobals();
  resetInfoSectionRegistry();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const readyView = (snapshot: ProcessSnapshot): ProcessSnapshotView => ({
  snapshot,
  loading: false,
  stale: false,
});

function viewProps(overrides: Partial<SectionPresentationProps>): SectionPresentationProps {
  return {
    active: true,
    view: { snapshot: null, loading: true, stale: false },
    group: null,
    ...overrides,
  };
}

const treeProcesses: ProcessRecord[] = [
  { pid: 100, ppid: 1, command: "/bin/zsh", state: "S", cwd: "/workspace/a" },
  {
    pid: 101,
    ppid: 100,
    command: "python3 -m http.server 8000",
    state: "S",
    cwd: "/workspace/a",
  },
  { pid: 102, ppid: 101, command: "worker", state: "S", cwd: null },
  // Parent never arrived in the scan: surfaces as a detached top-level node.
  { pid: 999, ppid: 555, command: "detached", state: "S", cwd: null },
];

const snapshotFixture: ProcessSnapshot = {
  state: "ready",
  sessions: [
    { name: "a", state: "running", processes: treeProcesses, listeners: [] },
    {
      name: "b",
      state: "running",
      processes: [
        { pid: 200, ppid: 1, command: "/bin/bash", state: "S", cwd: "/workspace/b" },
      ],
      listeners: [],
    },
    { name: "c", state: "notStarted", processes: [], listeners: [] },
  ],
};

describe("registerProcessPortSections", () => {
  test("contributes Processes and Ports sections below Session, each with its own frame", () => {
    registerInfoSection({
      id: "session",
      title: "Session",
      content: () => null,
      order: 0,
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    registerProcessPortSections();
    // Repeated startup wiring must not duplicate sections (registry guard).
    registerProcessPortSections();
    warn.mockRestore();

    const sections = getInfoSections();
    expect(sections.map((s) => s.id)).toEqual(["session", "processes", "ports"]);
    expect(sections.map((s) => s.title)).toEqual([
      "Session",
      "Processes",
      "Ports",
    ]);
    expect(sections.find((s) => s.id === "processes")!.content).toBeTypeOf(
      "function",
    );
    expect(sections.find((s) => s.id === "ports")!.content).toBeTypeOf(
      "function",
    );
    warn.mockRestore();
  });

  test("both sections render inside the Info panel below the Session section, each in its own titled frame", () => {
    registerInfoPanel();
    registerProcessPortSections();
    // The sections poll on mount; keep the snapshot pending so each section
    // renders its initial frame deterministically.
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));

    const { container } = render(
      <InfoPanel />,
    );

    const frames = [...container.querySelectorAll(".info-section")];
    expect(frames.map((f) => f.getAttribute("data-section"))).toEqual([
      "session",
      "processes",
      "ports",
    ]);
    expect(
      frames.map((f) => f.querySelector(".info-section__title")!.textContent),
    ).toEqual(["Session", "Processes", "Ports"]);
    for (const frame of frames) {
      expect(frame.querySelector(".info-section__body")).not.toBeNull();
    }
    // With no focused terminal each section owns its own empty presentation.
    expect(screen.getByTestId("info-no-session")).toBeTruthy();
    expect(screen.getByTestId("processes-no-session")).toBeTruthy();
    expect(screen.getByTestId("ports-no-session")).toBeTruthy();
  });
});

describe("buildProcessTree", () => {
  test("nests children under parents and keeps detached processes top-level", () => {
    const nodes = buildProcessTree(treeProcesses);
    expect(nodes.map((n) => n.record.pid)).toEqual([100, 999]);
    const [zsh] = nodes;
    expect(zsh.children.map((n) => n.record.pid)).toEqual([101]);
    expect(zsh.children[0].children.map((n) => n.record.pid)).toEqual([102]);
  });
});

describe("ProcessesSectionView presentation", () => {
  test("renders the active session's current process tree with renderable fields", () => {
    render(
      <ProcessesSectionView
        {...viewProps({
          view: readyView(snapshotFixture),
          group: snapshotFixture.sessions[0],
        })}
      />,
    );
    // Parent/child arrangement is visible via nesting.
    const pythonRow = screen.getByText("python3 -m http.server 8000");
    const workerRow = screen.getByText("worker");
    expect(
      pythonRow.closest("li")!.contains(workerRow.closest("li")),
    ).toBeTruthy();
    // Editable fields render: command, pid, cwd.
    expect(pythonRow.parentElement!.textContent).toContain("101");
    expect(screen.getAllByText("/workspace/a")).toHaveLength(2);
    // Unreadable cwd is omitted rather than fabricated.
    expect(workerRow.closest("li")!.querySelector(".process-row__cwd")).toBeNull();
    expect(screen.getByText("detached")).toBeTruthy();
  });

  test("shows the no-active-session placeholder when only an editor has focus", () => {
    render(
      <ProcessesSectionView
        {...viewProps({ active: false, view: readyView(snapshotFixture) })}
      />,
    );
    expect(screen.getByTestId("processes-no-session")).toBeTruthy();
    expect(screen.queryByText("python3 -m http.server 8000")).toBeNull();
  });

  test("shows Not started for a session without a PTY", () => {
    render(
      <ProcessesSectionView
        {...viewProps({
          view: readyView(snapshotFixture),
          group: snapshotFixture.sessions[2],
        })}
      />,
    );
    expect(screen.getByTestId("processes-not-started").textContent).toContain(
      "Not started",
    );
  });

  test("shows an explicit empty state for a running session with no processes", () => {
    render(
      <ProcessesSectionView
        {...viewProps({
          view: readyView(snapshotFixture),
          group: { name: "a", state: "running", processes: [], listeners: [] },
        })}
      />,
    );
    expect(screen.getByTestId("processes-empty").textContent).toContain(
      "No processes",
    );
  });

  test("shows inspection-unavailable for a failed group and for a failed snapshot", () => {
    render(
      <ProcessesSectionView
        {...viewProps({
          view: readyView(snapshotFixture),
          group: { name: "a", state: "unavailable", processes: [], listeners: [] },
        })}
      />,
    );
    expect(screen.getByTestId("processes-unavailable")).toBeTruthy();
    cleanup();
    render(
      <ProcessesSectionView
        {...viewProps({
          view: readyView({ state: "unavailable", sessions: [] }),
        })}
      />,
    );
    expect(screen.getByTestId("processes-unavailable")).toBeTruthy();
  });

  test("renders no lifecycle, forwarding, navigation, or arbitrary-host controls (read-only)", () => {
    const { container } = render(
      <ProcessesSectionView
        {...viewProps({
          view: readyView(snapshotFixture),
          group: snapshotFixture.sessions[0],
        })}
      />,
    );
    expect(
      container.querySelectorAll(
        "button, a, input, select, textarea, [role='button']",
      ),
    ).toHaveLength(0);
    expect(container.textContent).not.toMatch(
      /terminate|kill|stop|forward|open in browser/i,
    );
  });
});

describe("ProcessesSection container", () => {
  function Driver() {
    const { activateSession } = useActiveSession();
    return (
      <>
        <button onClick={() => activateSession("a")}>activate a</button>
        <button onClick={() => activateSession("b")}>activate b</button>
        <ProcessesSection />
      </>
    );
  }

  function stubFetchSequence(...responses: Array<() => Promise<Response>>) {
    const fetchMock = vi.fn();
    for (const respond of responses) fetchMock.mockImplementationOnce(respond);
    fetchMock.mockImplementation(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  test("polls every three seconds while mounted and refreshes the rendered tree", async () => {
    vi.useFakeTimers();
    const updated: ProcessSnapshot = {
      ...snapshotFixture,
      sessions: [
        {
          ...snapshotFixture.sessions[0],
          processes: [
            ...snapshotFixture.sessions[0].processes,
            { pid: 103, ppid: 100, command: "new-helper", state: "S", cwd: null },
          ],
        },
        ...snapshotFixture.sessions.slice(1),
      ],
    };
    const fetchMock = stubFetchSequence(
      async () => jsonResponse(snapshotFixture),
      async () => jsonResponse(updated),
    );

    render(
      <Driver />,
    );
    act(() => screen.getByText("activate a").click());
    // Panels follow the active session without any session-scoped fetch:
    // every request is the whole-snapshot endpoint.
    // Initial poll resolves with the fixture tree.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByText("python3 -m http.server 8000")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/sessions/processes",
      undefined,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    // The refresh exposed the newly spawned process.
    expect(screen.getByText("new-helper")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("selects only the active session out of the all-session snapshot and follows switches", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(snapshotFixture));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <Driver />,
    );
    act(() => screen.getByText("activate a").click());
    expect(await screen.findByText("python3 -m http.server 8000")).toBeTruthy();
    // Another session's tree stays out of the panel.
    expect(screen.queryByText("/bin/bash")).toBeNull();

    act(() => screen.getByText("activate b").click());
    expect(screen.getByText("/bin/bash")).toBeTruthy();
    expect(screen.queryByText("python3 -m http.server 8000")).toBeNull();
    // Local re-render only — no session-scoped request for the switch.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("cleanup stops polling when the panel unmounts mid-request", async () => {
    vi.useFakeTimers();
    let resolvePending: ((r: Response) => void) | undefined;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolvePending = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = render(
      <ProcessesSection />,
    );
    expect(screen.getByTestId("processes-loading")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    unmount();
    // The in-flight response landing after unmount is stale — discarded.
    resolvePending?.(jsonResponse(snapshotFixture));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
