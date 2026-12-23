import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  VscodeLogLine,
  VscodeStatus,
} from "../../../../../utils/vscodeApi";

const h = vi.hoisted(() => ({
  available: true,
  status: null as VscodeStatus | null,
  logs: [] as VscodeLogLine[],
  start: vi.fn(),
  stop: vi.fn(),
}));

vi.mock("../../../../../server/endpoint", () => ({
  isServerAvailable: () => h.available,
}));

vi.mock("../../../../../utils/vscodeApi", () => ({
  fetchVscodeStatus: async () => h.status,
  fetchVscodeLogs: async () => h.logs,
  startVscodeServer: () => h.start(),
  stopVscodeServer: () => h.stop(),
}));

import { VscodeServerBlock } from "../VscodeServerBlock";

function status(overrides: Partial<VscodeStatus> = {}): VscodeStatus {
  return {
    configured: true,
    state: "running",
    pid: 4242,
    baseUrl: "http://127.0.0.1:9000",
    relayAddress: "127.0.0.1:9001",
    restarts: 0,
    lastError: null,
    ...overrides,
  };
}

const stopped = status({ state: "stopped", pid: null, baseUrl: null });

beforeEach(() => {
  h.available = true;
  h.status = status();
  h.logs = [];
  h.start.mockReset();
  h.stop.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("VscodeServerBlock", () => {
  it("shows a running server and stops it on request", async () => {
    h.stop.mockImplementation(async () => {
      h.status = stopped;
      return stopped;
    });
    render(<VscodeServerBlock />);

    expect((await screen.findByTestId("vscode-status")).textContent).toContain(
      "Running.",
    );
    expect(screen.getByText("Process id").nextElementSibling?.textContent).toBe(
      "4242",
    );
    expect(
      screen.getByText("Extension host").nextElementSibling?.textContent,
    ).toBe("http://127.0.0.1:9000");
    expect(
      screen.getByText("Relay address").nextElementSibling?.textContent,
    ).toBe("127.0.0.1:9001");

    fireEvent.click(
      screen.getByRole("button", { name: "Stop VS Code server" }),
    );

    await waitFor(() => expect(h.stop).toHaveBeenCalledTimes(1));
    expect((await screen.findByTestId("vscode-status")).textContent).toContain(
      "Stopped.",
    );
  });

  it("starts a stopped server", async () => {
    h.status = stopped;
    h.start.mockImplementation(async () => {
      h.status = status();
      return h.status;
    });
    render(<VscodeServerBlock />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Start VS Code server" }),
    );

    await waitFor(() => expect(h.start).toHaveBeenCalledTimes(1));
    expect((await screen.findByTestId("vscode-status")).textContent).toContain(
      "Running.",
    );
  });

  it("surfaces a failed start without leaving the button busy", async () => {
    h.status = stopped;
    h.start.mockRejectedValue(new Error("VS Code readiness timed out"));
    render(<VscodeServerBlock />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Start VS Code server" }),
    );

    expect((await screen.findByRole("alert")).textContent).toContain(
      "VS Code readiness timed out",
    );
    expect(
      (
        screen.getByRole("button", {
          name: "Start VS Code server",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("keeps a failure's reason in the header and out of the facts", async () => {
    h.status = status({
      state: "failed",
      pid: null,
      baseUrl: null,
      relayAddress: null,
      lastError: "port 9000 is taken",
    });
    render(<VscodeServerBlock />);

    expect((await screen.findByTestId("vscode-status")).textContent).toContain(
      "Failed: port 9000 is taken",
    );
    expect(screen.queryByText("Last error")).toBeNull();
  });

  it("opens on Lifecycle and swaps to the log on request", async () => {
    h.logs = [
      { id: 1, stream: "supervisor", text: "server ready (pid 4242)" },
      { id: 2, stream: "stdout", text: "extension host listening" },
    ];
    render(<VscodeServerBlock />);

    const lifecycle = await screen.findByRole("tab", { name: "Lifecycle" });
    const log = screen.getByRole("tab", { name: "Log" });
    expect(lifecycle.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("vscode-logs").hidden).toBe(true);

    fireEvent.click(log);

    expect(log.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("vscode-logs").hidden).toBe(false);
    expect(screen.getByRole("tabpanel", { name: "Log" }).textContent).toContain(
      "supervisor",
    );
    expect(screen.getByText("extension host listening")).toBeTruthy();
    expect(screen.getByText("server ready (pid 4242)")).toBeTruthy();
    expect(screen.queryByRole("tabpanel", { name: "Lifecycle" })).toBeNull();
  });

  it("offers no controls when the server is not configured", async () => {
    h.status = status({
      configured: false,
      state: "not_configured",
      pid: null,
      baseUrl: null,
    });
    render(<VscodeServerBlock />);

    expect((await screen.findByTestId("vscode-status")).textContent).toContain(
      "Not configured on this server.",
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("asks for the ttyx server when none is running", () => {
    h.available = false;
    render(<VscodeServerBlock />);

    expect(screen.getByTestId("vscode-server").textContent).toContain(
      "start that server above",
    );
    expect(screen.queryByTestId("vscode-logs")).toBeNull();
  });
});
