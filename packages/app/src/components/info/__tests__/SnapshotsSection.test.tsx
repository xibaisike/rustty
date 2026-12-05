import { act, cleanup, render, screen, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test as it, vi } from "vitest";
import { useActiveSession } from "../../../dock/controller/ActiveSessionController";
import {
  getInfoSections,
  registerInfoSection,
  resetInfoSectionRegistry,
} from "../InfoSectionRegistry";
import { registerSnapshotsSection } from "../registerSnapshotsSection";
import {
  SnapshotsSection,
  SnapshotsSectionView,
  isValidSnapshotName,
  type SnapshotsSectionViewProps,
} from "../SnapshotsSection";
import type { SnapshotListResponse } from "../../../utils/snapshotApi";
import { registerInfoPanel } from "../registerInfoPanel";
import { InfoPanel } from "../InfoPanel";

// The Session section's repository watch is an EventSource hub; jsdom has none.
vi.mock("../../filesystem/WatchHub", () => ({
  WatchHub: class {
    start() {}
    close() {}
  },
}));

/** Active-session state is module-global; clear leftovers between tests. */
function resetActiveSession() {
  function Reset() {
    const { activeSessionId, deleteSession } = useActiveSession();
    if (activeSessionId !== null) deleteSession(activeSessionId);
    return null;
  }
  const { unmount } = render(
    <Reset />,
  );
  unmount();
}

beforeEach(() => {
  vi.unstubAllGlobals();
  resetInfoSectionRegistry();
  resetActiveSession();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const listFixture: SnapshotListResponse = {
  snapshots: [
    { name: "20240102-030405", type: "full", size: 12, createdAt: 1704174245 },
    { name: "man-ls", type: "deep", size: 84, createdAt: 1704174300 },
  ],
  deep: { eligible: true, app: "man" },
  capture: null,
};

const emptyEligible: SnapshotListResponse = {
  snapshots: [],
  deep: { eligible: true, app: "more" },
  capture: null,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function viewProps(
  overrides: Partial<SnapshotsSectionViewProps>,
): SnapshotsSectionViewProps {
  return {
    active: true,
    sessionName: "web-1",
    view: { data: null, loading: true, stale: false },
    busy: false,
    error: null,
    onCreateFull: vi.fn(),
    onCreateDeep: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
    ...overrides,
  };
}

describe("registerSnapshotsSection", () => {
  it("contributes the Snapshots section below Session with its own frame", () => {
    registerInfoSection({ id: "session", title: "Session", content: () => null, order: 0 });
    registerInfoSection({ id: "processes", title: "Processes", content: () => null });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    registerSnapshotsSection();
    registerSnapshotsSection(); // duplicate-id guard absorbs repeats
    warn.mockRestore();

    const sections = getInfoSections();
    expect(sections.map((s) => s.id)).toEqual(["session", "snapshots", "processes"]);
    expect(sections.find((s) => s.id === "snapshots")!.title).toBe("Snapshots");
  });
});

describe("isValidSnapshotName", () => {
  it("mirrors the server rule", () => {
    expect(isValidSnapshotName("man-ls")).toBe(true);
    expect(isValidSnapshotName("20240102-030405-2")).toBe(true);
    for (const bad of ["", "..", ".hidden", "a/b", "has space", "-lead", "x".repeat(65)]) {
      expect(isValidSnapshotName(bad)).toBe(false);
    }
  });
});

describe("SnapshotsSectionView presentation", () => {
  it("shows the no-active-session placeholder", () => {
    render(<SnapshotsSectionView {...viewProps({ active: false, sessionName: null })} />);
    expect(screen.getByTestId("snapshots-no-session")).toBeTruthy();
    expect(screen.queryByTestId("snapshot-create-full")).toBeNull();
  });

  it("shows loading until the first response arrives", () => {
    render(<SnapshotsSectionView {...viewProps({})} />);
    expect(screen.getByTestId("snapshots-loading")).toBeTruthy();
  });

  it("shows an error state when the first load failed", () => {
    render(
      <SnapshotsSectionView
        {...viewProps({ view: { data: null, loading: false, stale: true } })}
      />,
    );
    expect(screen.getByTestId("snapshots-unavailable")).toBeTruthy();
  });

  it("shows the empty state with the create affordances", () => {
    render(
      <SnapshotsSectionView {...viewProps({ view: { data: emptyEligible, loading: false, stale: false } })} />,
    );
    expect(screen.getByTestId("snapshots-empty").textContent).toContain("No snapshots yet");
    expect(screen.getByTestId("snapshot-create-full")).toBeTruthy();
    expect(screen.getByTestId("snapshot-create-deep")).toBeTruthy();
  });

  it("lists rows with name, type badge and size", () => {
    render(
      <SnapshotsSectionView {...viewProps({ view: { data: listFixture, loading: false, stale: false } })} />,
    );
    const rows = [...document.querySelectorAll(".snapshot-row")];
    expect(rows.map((r) => r.getAttribute("data-name"))).toEqual([
      "20240102-030405",
      "man-ls",
    ]);
    expect(screen.getByText("full").className).toContain("snapshot-row__badge--full");
    expect(screen.getByText("deep").className).toContain("snapshot-row__badge--deep");
    expect(screen.getByText("12 kb")).toBeTruthy();
    expect(screen.getByText("84 kb")).toBeTruthy();
  });

  it("retains the list with a stale notice after a failed refresh", () => {
    render(
      <SnapshotsSectionView {...viewProps({ view: { data: listFixture, loading: false, stale: true } })} />,
    );
    expect(screen.getByTestId("snapshots-stale")).toBeTruthy();
    expect(screen.getByTestId("snapshots-list")).toBeTruthy();
  });

  it("surfaces a mutation error inline without hiding the list", () => {
    render(
      <SnapshotsSectionView
        {...viewProps({
          view: { data: listFixture, loading: false, stale: false },
          error: "Snapshot request failed (409). deep not eligible",
        })}
      />,
    );
    expect(screen.getByTestId("snapshots-error").textContent).toContain("409");
    expect(screen.getByTestId("snapshots-list")).toBeTruthy();
  });
});

describe("SnapshotsSectionView actions", () => {
  it("renders download and open anchors with the right affordances", () => {
    render(
      <SnapshotsSectionView {...viewProps({ view: { data: listFixture, loading: false, stale: false } })} />,
    );
    const download = screen.getByTitle("Download man-ls").closest("a")!;
    expect(download.getAttribute("href")).toBe(
      "/api/sessions/web-1/snapshots/man-ls?download=1",
    );
    expect(download.hasAttribute("download")).toBe(true);

    const open = screen.getByTitle("Open man-ls in a new tab").closest("a")!;
    expect(open.getAttribute("href")).toBe("/api/sessions/web-1/snapshots/man-ls");
    expect(open.getAttribute("target")).toBe("_blank");
    expect(open.getAttribute("rel")).toBe("noreferrer");
  });

  it("creates full snapshots from the header button", () => {
    const props = viewProps({ view: { data: emptyEligible, loading: false, stale: false } });
    render(<SnapshotsSectionView {...props} />);
    fireEvent.click(screen.getByTestId("snapshot-create-full"));
    expect(props.onCreateFull).toHaveBeenCalledTimes(1);
  });

  it("two-tap deletes a snapshot", () => {
    const props = viewProps({ view: { data: listFixture, loading: false, stale: false } });
    render(<SnapshotsSectionView {...props} />);
    const del = screen.getByTitle("Delete 20240102-030405");
    fireEvent.click(del);
    // First tap arms confirmation.
    const confirm = screen.getByTitle("Confirm delete 20240102-030405");
    expect(props.onDelete).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    expect(props.onDelete).toHaveBeenCalledWith("20240102-030405");
  });

  it("renames inline with validation", () => {
    const props = viewProps({ view: { data: listFixture, loading: false, stale: false } });
    render(<SnapshotsSectionView {...props} />);
    fireEvent.click(screen.getByTitle("Rename man-ls"));

    const input = screen.getByLabelText("New snapshot name") as HTMLInputElement;
    expect(input.value).toBe("man-ls");

    // Invalid drafts keep Save disabled; no mutation fires.
    fireEvent.change(input, { target: { value: "has space" } });
    const save = screen.getByText("Save") as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.change(input, { target: { value: "man-ls-1" } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(props.onRename).toHaveBeenCalledWith("man-ls", "man-ls-1");
    // Rename row closed after submit.
    expect(screen.queryByLabelText("New snapshot name")).toBeNull();
  });

    it("cancels rename with Escape", () => {
    render(
      <SnapshotsSectionView {...viewProps({ view: { data: listFixture, loading: false, stale: false } })} />,
    );
    fireEvent.click(screen.getByTitle("Rename man-ls"));
    fireEvent.keyDown(screen.getByLabelText("New snapshot name"), { key: "Escape" });
    expect(screen.queryByLabelText("New snapshot name")).toBeNull();
    expect(screen.getByTitle("Rename man-ls")).toBeTruthy();
  });

  it("gates the deep button on eligibility, conveying the reason", () => {
    const props = viewProps({ view: { data: listFixture, loading: false, stale: false } });
    const { unmount } = render(<SnapshotsSectionView {...props} />);
    const eligible = screen.getByTestId("snapshot-create-deep") as HTMLButtonElement;
    expect(eligible.disabled).toBe(false);
    expect(eligible.title).toContain("man");
    fireEvent.click(eligible);
    expect(props.onCreateDeep).toHaveBeenCalledTimes(1);
    unmount();

    // The session shell in the foreground disables the button and says why.
    render(
      <SnapshotsSectionView
        {...viewProps({
          view: {
            data: { ...listFixture, deep: { eligible: false, app: "zsh" } },
            loading: false,
            stale: false,
          },
        })}
      />,
    );
    const denied = screen.getByTestId("snapshot-create-deep") as HTMLButtonElement;
    expect(denied.disabled).toBe(true);
    expect(denied.title).toContain("zsh");
    expect(denied.title).toMatch(/not the shell/);
    cleanup();

    // No PTY yet: generic reason, still disabled.
    render(
      <SnapshotsSectionView
        {...viewProps({
          view: {
            data: { ...listFixture, deep: { eligible: false, app: null } },
            loading: false,
            stale: false,
          },
        })}
      />,
    );
    const noApp = screen.getByTestId("snapshot-create-deep") as HTMLButtonElement;
    expect(noApp.disabled).toBe(true);
    expect(noApp.title).toMatch(/app running in the session foreground/);
  });

  it("shows a pending state and locks the deep button while a capture runs", () => {
    render(
      <SnapshotsSectionView
        {...viewProps({
          view: {
            data: {
              ...emptyEligible,
              capture: { captureId: "capture-1", state: "running", reason: null, pages: 4, snapshot: null },
            },
            loading: false,
            stale: false,
          },
        })}
      />,
    );
    const pending = screen.getByTestId("snapshots-capture-pending");
    expect(pending.textContent).toContain("running");
    expect(pending.textContent).toContain("4 pages");
    const deep = screen.getByTestId("snapshot-create-deep") as HTMLButtonElement;
    expect(deep.disabled).toBe(true);
    // Full snapshots stay available while the deep job runs.
    expect((screen.getByTestId("snapshot-create-full") as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByTestId("snapshots-capture-failed")).toBeNull();
  });

  it("surfaces a failed capture's reason without hiding the list", () => {
    render(
      <SnapshotsSectionView
        {...viewProps({
          view: {
            data: {
              ...listFixture,
              capture: {
                captureId: "capture-1",
                state: "failed",
                reason: "agent run exited without finishing",
                pages: 2,
                snapshot: null,
              },
            },
            loading: false,
            stale: false,
          },
        })}
      />,
    );
    const failed = screen.getByTestId("snapshots-capture-failed");
    expect(failed.textContent).toContain("agent run exited without finishing");
    expect(screen.getByTestId("snapshots-list")).toBeTruthy();
    expect(screen.queryByTestId("snapshots-capture-pending")).toBeNull();
    // The job is over: the deep button is offered again.
    expect((screen.getByTestId("snapshot-create-deep") as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows no capture line once the job is done", () => {
    render(
      <SnapshotsSectionView
        {...viewProps({
          view: {
            data: {
              ...listFixture,
              capture: { captureId: "capture-1", state: "done", reason: null, pages: 12, snapshot: "man-ls" },
            },
            loading: false,
            stale: false,
          },
        })}
      />,
    );
    expect(screen.queryByTestId("snapshots-capture-pending")).toBeNull();
    expect(screen.queryByTestId("snapshots-capture-failed")).toBeNull();
  });

  it("disables create buttons while a mutation is in flight", () => {
    render(
      <SnapshotsSectionView
        {...viewProps({
          view: { data: emptyEligible, loading: false, stale: false },
          busy: true,
        })}
      />,
    );
    expect((screen.getByTestId("snapshot-create-full") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("snapshot-create-deep") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("SnapshotsSection container", () => {
  function Driver() {
    const { activateSession } = useActiveSession();
    return (
      <>
        <button onClick={() => activateSession("web-1")}>activate web-1</button>
        <button onClick={() => activateSession("web-2")}>activate web-2</button>
        <SnapshotsSection />
      </>
    );
  }

  it("fetches the active session, follows switches, and polls every 3 s", async () => {
    vi.useFakeTimers();
    const otherSession: SnapshotListResponse = {
      snapshots: [{ name: "other", type: "full", size: 2, createdAt: 1 }],
      deep: { eligible: false, app: "sh" },
      capture: null,
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      jsonResponse(String(input).includes("web-2") ? otherSession : listFixture),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <Driver />,
    );
    // No active session yet: placeholder, no fetch.
    expect(screen.getByTestId("snapshots-no-session")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    act(() => screen.getByText("activate web-1").click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("man-ls")).toBeTruthy();
    expect(fetchMock).toHaveBeenLastCalledWith("/api/sessions/web-1/snapshots", undefined);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Switching sessions reselects the endpoint and swaps the list.
    act(() => screen.getByText("activate web-2").click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("other")).toBeTruthy();
    expect(screen.queryByText("man-ls")).toBeNull();
    expect(fetchMock).toHaveBeenLastCalledWith("/api/sessions/web-2/snapshots", undefined);
  });

  it("refreshes immediately after creating a snapshot", async () => {
    vi.useFakeTimers();
    const created = { name: "20240102-030406", type: "full", size: 9, createdAt: 2 };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST") return jsonResponse(created, 201);
      return jsonResponse({
        snapshots: url.includes("refetch") ? [] : [created],
        deep: { eligible: true, app: "man" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <Driver />,
    );
    act(() => screen.getByText("activate web-1").click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByTestId("snapshot-create-full"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const methods = fetchMock.mock.calls.map(([, init]) => init?.method ?? "GET");
    expect(methods).toEqual(["GET", "POST", "GET"]);
    expect(screen.getByText(created.name)).toBeTruthy();
  });

  it("surfaces a deep-capture conflict inline and keeps polling", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        return jsonResponse({ error: "deep not eligible" }, 409);
      }
      return jsonResponse({ ...listFixture, deep: { eligible: true, app: "man" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <Driver />,
    );
    act(() => screen.getByText("activate web-1").click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByTestId("snapshot-create-deep"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("snapshots-error").textContent).toContain("409");
    // The list stays visible and the poll chain continues.
    expect(screen.getByTestId("snapshots-list")).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(fetchMock.mock.calls.map(([, init]) => init?.method ?? "GET")).toContain("GET");
  });

  it("starts a deep capture via 202 and follows it to done through polling", async () => {
    vi.useFakeTimers();
    let phase: "idle" | "running" | "done" = "idle";
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        phase = "running";
        return jsonResponse({ captureId: "capture-1", runId: "run-9", state: "running" }, 202);
      }
      if (phase === "running") {
        return jsonResponse({
          ...emptyEligible,
          capture: { captureId: "capture-1", state: "running", pages: 3 },
        });
      }
      if (phase === "done") {
        return jsonResponse({
          snapshots: [{ name: "man-ls", type: "deep", size: 84, createdAt: 2 }],
          deep: { eligible: true, app: "man" },
          capture: { captureId: "capture-1", state: "done", pages: 12, snapshot: "man-ls" },
        });
      }
      return jsonResponse(emptyEligible);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<Driver />);
    act(() => screen.getByText("activate web-1").click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    fireEvent.click(screen.getByTestId("snapshot-create-deep"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    // The 202 POST carried deep=1; the immediate refresh shows the pending job.
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(String(post![0])).toBe("/api/sessions/web-1/snapshots?deep=1");
    expect(screen.getByTestId("snapshots-capture-pending")).toBeTruthy();
    expect((screen.getByTestId("snapshot-create-deep") as HTMLButtonElement).disabled).toBe(true);

    // The next poll completes the job: the snapshot appears, pending clears.
    phase = "done";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.queryByTestId("snapshots-capture-pending")).toBeNull();
    expect(screen.getByText("man-ls")).toBeTruthy();
    expect((screen.getByTestId("snapshot-create-deep") as HTMLButtonElement).disabled).toBe(false);
  });

  it("surfaces a failed capture's reason from the list without a mutation error", async () => {
    vi.useFakeTimers();
    let phase: "idle" | "running" | "failed" = "idle";
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        phase = "running";
        return jsonResponse({ captureId: "capture-1", runId: "run-9", state: "running" }, 202);
      }
      if (phase === "running") {
        return jsonResponse({
          ...emptyEligible,
          capture: { captureId: "capture-1", state: "running", pages: 1 },
        });
      }
      if (phase === "failed") {
        return jsonResponse({
          ...emptyEligible,
          capture: {
            captureId: "capture-1",
            state: "failed",
            reason: "agent run exited without finishing",
            pages: 1,
          },
        });
      }
      return jsonResponse(emptyEligible);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<Driver />);
    act(() => screen.getByText("activate web-1").click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByTestId("snapshot-create-deep"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    phase = "failed";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByTestId("snapshots-capture-failed").textContent).toContain(
      "agent run exited without finishing",
    );
    // The failure came from the job, not the request: no mutation error banner.
    expect(screen.queryByTestId("snapshots-error")).toBeNull();
    expect(screen.queryByTestId("snapshots-capture-pending")).toBeNull();
  });

  it("two-tap deletes a snapshot and refreshes the list", async () => {
    vi.useFakeTimers();
    let deleted = false;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "DELETE") {
        deleted = true;
        return new Response(null, { status: 204 });
      }
      return jsonResponse({
        snapshots: deleted ? [] : listFixture.snapshots,
        deep: { eligible: true, app: "man" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <Driver />,
    );
    act(() => screen.getByText("activate web-1").click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    fireEvent.click(screen.getByTitle("Delete 20240102-030405"));
    fireEvent.click(screen.getByTitle("Confirm delete 20240102-030405"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const methods = fetchMock.mock.calls.map(([, init]) => init?.method ?? "GET");
    expect(methods).toContain("DELETE");
    expect(methods[methods.length - 1]).toBe("GET");
    expect(screen.queryByText("20240102-030405")).toBeNull();
  });
});

describe("SnapshotsSection in the Info panel", () => {
  it("renders below the Session section in its own titled frame", () => {
    registerInfoPanel();
    registerSnapshotsSection();
    // The section polls on mount; keep the fetch pending for determinism.
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));

    const { container } = render(
      <InfoPanel />,
    );
    const frames = [...container.querySelectorAll(".info-section")];
    expect(frames.map((f) => f.getAttribute("data-section"))).toEqual([
      "session",
      "snapshots",
    ]);
    expect(
      frames.map((f) => f.querySelector(".info-section__title")!.textContent),
    ).toEqual(["Session", "Snapshots"]);
    expect(screen.getByTestId("snapshots-no-session")).toBeTruthy();
  });
});
