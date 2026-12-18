import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ActionResult = { ok: true } | { ok: false; error: string };

const h = vi.hoisted(() => ({
  desktop: true,
  port: null as number | null,
  start: vi.fn(async (_port: number): Promise<ActionResult> => ({ ok: true })),
  stop: vi.fn(async (): Promise<ActionResult> => ({ ok: true })),
}));

vi.mock("../../../../../contants/tauri", () => ({
  isTauri: () => h.desktop,
}));

vi.mock("../../../../../server/endpoint", () => ({
  getServerEndpoint: () =>
    h.port === null
      ? { mode: "offline" }
      : {
          mode: "remote",
          origin: `http://127.0.0.1:${h.port}`,
          port: h.port,
        },
  serverPort: () => h.port,
  isServerAvailable: () => h.port !== null,
}));

vi.mock("../../../../../server/actions", () => ({
  startServer: (port: number) => h.start(port),
  stopServer: () => h.stop(),
}));

vi.mock("../../../../../utils/vscodeApi", () => ({
  fetchVscodeStatus: async () => ({
    configured: true,
    state: "running",
    pid: 4242,
    baseUrl: "http://127.0.0.1:9000",
    relayAddress: "127.0.0.1:9001",
    restarts: 0,
    lastError: null,
  }),
  fetchVscodeLogs: async () => [],
  startVscodeServer: async () => {
    throw new Error("not used");
  },
  stopVscodeServer: async () => {
    throw new Error("not used");
  },
}));

import { serverPortStore } from "../../../../../settings/serverPort";
import { ServerSection } from "../ServerSection";

beforeEach(() => {
  window.localStorage.clear();
  h.desktop = true;
  h.port = null;
  h.start.mockClear();
  h.start.mockResolvedValue({ ok: true });
  h.stop.mockClear();
  h.stop.mockResolvedValue({ ok: true });
  serverPortStore.set(7681);
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("ServerSection", () => {
  it("starts the desktop server with the persisted port", async () => {
    serverPortStore.set(7682);
    render(<ServerSection />);

    const port = screen.getByLabelText("Port") as HTMLInputElement;
    expect(port.value).toBe("7682");
    fireEvent.click(screen.getByRole("button", { name: "Start server" }));

    await waitFor(() => expect(h.start).toHaveBeenCalledWith(7682));
  });

  it("shows the bind error and stays on the stopped state", async () => {
    h.start.mockResolvedValue({ ok: false, error: "address already in use" });
    render(<ServerSection />);

    fireEvent.click(screen.getByRole("button", { name: "Start server" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "address already in use",
    );
    expect(
      (
        screen.getByRole("button", {
          name: "Start server",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("refuses an out-of-range port before calling the bridge", () => {
    render(<ServerSection />);

    fireEvent.change(screen.getByLabelText("Port"), {
      target: { value: "70000" },
    });

    expect(screen.getByRole("alert").textContent).toContain(
      "Enter a port between 1 and 65535",
    );
    expect(
      (
        screen.getByRole("button", {
          name: "Start server",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(h.start).not.toHaveBeenCalled();
  });

  it("stops a running server only after confirmation", async () => {
    h.port = 9999;
    render(<ServerSection />);

    expect(screen.getByTestId("server-status").textContent).toContain(
      "Running on 127.0.0.1:9999",
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop server" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Stop the server?");
    expect(h.stop).not.toHaveBeenCalled();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Stop server" }),
    );
    await waitFor(() => expect(h.stop).toHaveBeenCalledTimes(1));
  });

  it("does not offer lifecycle controls outside the desktop shell", () => {
    h.desktop = false;
    render(<ServerSection />);

    expect(screen.queryByRole("button", { name: "Start server" })).toBeNull();
    expect(screen.getByTestId("server-status").textContent).toContain(
      "manage it",
    );
  });
});
