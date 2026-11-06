import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useActiveSession } from "../../../dock/controller/ActiveSessionController";
import type { ProcessSnapshot } from "../../../utils/processApi";
import { formatEndpoint, PortsSection, PortsSectionView } from "../PortsSection";
import type { SectionPresentationProps } from "../ProcessesSection";
import type { ProcessSnapshotView } from "../useProcessSnapshot";

beforeEach(() => vi.unstubAllGlobals());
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

function viewProps(overrides: Partial<SectionPresentationProps>): SectionPresentationProps {
  return {
    active: true,
    view: { snapshot: null, loading: true, stale: false },
    group: null,
    ...overrides,
  };
}

const readyView = (snapshot: ProcessSnapshot): ProcessSnapshotView => ({
  snapshot,
  loading: false,
  stale: false,
});

const snapshotFixture: ProcessSnapshot = {
  state: "ready",
  sessions: [
    {
      name: "a",
      state: "running",
      processes: [],
      listeners: [
        {
          protocol: "tcp",
          localAddress: "127.0.0.1",
          localPort: 8000,
          pid: 101,
          command: "python3 -m http.server 8000",
        },
        {
          protocol: "udp",
          localAddress: "::1",
          localPort: 5353,
          pid: 102,
          command: null,
        },
      ],
    },
    {
      name: "b",
      state: "running",
      processes: [],
      listeners: [
        {
          protocol: "tcp",
          localAddress: "0.0.0.0",
          localPort: 3000,
          pid: 200,
          command: "vite dev",
        },
      ],
    },
    { name: "c", state: "notStarted", processes: [], listeners: [] },
  ],
};

describe("formatEndpoint", () => {
  test("brackets IPv6 hosts so host:port stays unambiguous", () => {
    expect(
      formatEndpoint({
        protocol: "tcp",
        localAddress: "::1",
        localPort: 8080,
        pid: 1,
        command: null,
      }),
    ).toBe("[::1]:8080");
    expect(
      formatEndpoint({
        protocol: "tcp",
        localAddress: "127.0.0.1",
        localPort: 8080,
        pid: 1,
        command: null,
      }),
    ).toBe("127.0.0.1:8080");
  });
});

describe("PortsSectionView presentation", () => {
  test("renders protocol, host, port, and owning process per listener", () => {
    render(
      <PortsSectionView
        {...viewProps({
          view: readyView(snapshotFixture),
          group: snapshotFixture.sessions[0],
        })}
      />,
    );
    expect(screen.getByText("TCP")).toBeTruthy();
    expect(screen.getByText("127.0.0.1:8000")).toBeTruthy();
    expect(screen.getByText("python3 -m http.server 8000")).toBeTruthy();
    expect(screen.getByText("UDP")).toBeTruthy();
    expect(screen.getByText("[::1]:5353")).toBeTruthy();
    // The commandless udp socket degrades to its pid rather than breaking.
    expect(screen.getByText("pid 102")).toBeTruthy();
  });

  test("shows no-session, loading, not-started, and inspection-unavailable states explicitly", () => {
    render(<PortsSectionView {...viewProps({ active: false, view: readyView(snapshotFixture) })} />);
    expect(screen.getByTestId("ports-no-session")).toBeTruthy();
    cleanup();

    render(<PortsSectionView {...viewProps({})} />);
    expect(screen.getByTestId("ports-loading")).toBeTruthy();
    cleanup();

    render(
      <PortsSectionView
        {...viewProps({ view: readyView(snapshotFixture), group: snapshotFixture.sessions[2] })}
      />,
    );
    expect(screen.getByTestId("ports-not-started")).toBeTruthy();
    cleanup();

    render(
      <PortsSectionView
        {...viewProps({ view: readyView({ state: "unavailable", sessions: [] }) })}
      />,
    );
    expect(screen.getByTestId("ports-unavailable")).toBeTruthy();
    cleanup();

    render(
      <PortsSectionView
        {...viewProps({
          view: readyView(snapshotFixture),
          group: { name: "a", state: "unavailable", processes: [], listeners: [] },
        })}
      />,
    );
    expect(screen.getByTestId("ports-unavailable")).toBeTruthy();
  });

  test("shows an explicit empty state when the session has no listeners", () => {
    render(
      <PortsSectionView
        {...viewProps({
          view: readyView(snapshotFixture),
          group: { name: "a", state: "running", processes: [], listeners: [] },
        })}
      />,
    );
    expect(screen.getByTestId("ports-empty").textContent).toContain(
      "No listening ports",
    );
  });

  test("renders no forwarding, navigation, or arbitrary-host controls (read-only)", () => {
    const { container } = render(
      <PortsSectionView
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
      /forward|open in browser|terminate|kill/i,
    );
  });
});

describe("PortsSection container polling", () => {
  function Driver() {
    const { activateSession } = useActiveSession();
    return (
      <>
        <button onClick={() => activateSession("a")}>activate a</button>
        <button onClick={() => activateSession("b")}>activate b</button>
        <PortsSection />
      </>
    );
  }

  test("selects the active session's listeners from the all-session snapshot", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(snapshotFixture));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <Driver />,
    );
    act(() => screen.getByText("activate a").click());
    expect(await screen.findByText("127.0.0.1:8000")).toBeTruthy();
    // Another session's listener stays out of the panel.
    expect(screen.queryByText("0.0.0.0:3000")).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith("/api/sessions/processes", undefined);

    // Switching focus re-selects the group locally — no new request.
    act(() => screen.getByText("activate b").click());
    expect(screen.getByText("0.0.0.0:3000")).toBeTruthy();
    expect(screen.queryByText("127.0.0.1:8000")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("a failed refresh retains the last successful data, flags it stale, and keeps polling", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn();
    fetchMock.mockImplementationOnce(async () => jsonResponse(snapshotFixture));
    fetchMock.mockImplementationOnce(async () =>
      jsonResponse({ message: "server error" }, 500),
    );
    // Steady state after the failure.
    fetchMock.mockImplementation(async () => jsonResponse(snapshotFixture));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <Driver />,
    );
    act(() => screen.getByText("activate a").click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("127.0.0.1:8000")).toBeTruthy();

    // The next poll fails: last data stays visible and is flagged stale.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByText("127.0.0.1:8000")).toBeTruthy();
    expect(screen.getByTestId("ports-stale").textContent).toContain("stale");

    // Polling keeps retrying; a success clears the stale notice.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByText("127.0.0.1:8000")).toBeTruthy();
    expect(screen.queryByTestId("ports-stale")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test("an initial failure shows the inspection-unavailable state without fabricated data", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => {
      throw new Error("network down");
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <Driver />,
    );
    act(() => screen.getByText("activate a").click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("ports-unavailable")).toBeTruthy();
    expect(screen.queryByText("127.0.0.1:8000")).toBeNull();
  });
});
