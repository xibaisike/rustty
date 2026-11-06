import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  tauri: false,
  fail: false,
  status: { running: false, port: 0, address: "" },
}));

vi.mock("../desktop", () => ({
  isTauri: () => h.tauri,
  readServerStatus: async () => {
    if (h.fail) throw new Error("ipc unavailable");
    return { ...h.status };
  },
}));

/** A fresh module graph per test: the endpoint is resolved once per document. */
async function endpointModule() {
  vi.resetModules();
  return import("../endpoint");
}

beforeEach(() => {
  h.tauri = false;
  h.fail = false;
  h.status = { running: false, port: 0, address: "" };
  window.history.replaceState({}, "", "/");
});

describe("server endpoint", () => {
  it("keeps the page origin when a server served the UI", async () => {
    const {
      apiUrl,
      getServerEndpoint,
      isServerAvailable,
      resolveServerEndpoint,
      wsUrl,
    } = await endpointModule();

    await resolveServerEndpoint();

    expect(getServerEndpoint()).toEqual({ mode: "same-origin" });
    expect(isServerAvailable()).toBe(true);
    expect(apiUrl("/api/sessions")).toBe("/api/sessions");
    expect(wsUrl("/ws")).toBe("ws://localhost:3000/ws");
  });

  it("keeps a reverse-proxy mount in the same-origin URLs", async () => {
    window.history.replaceState({}, "", "/mounted/here/");
    const { apiUrl, resolveServerEndpoint, wsUrl } = await endpointModule();

    await resolveServerEndpoint();

    expect(apiUrl("/api/files/tree")).toBe("/mounted/here/api/files/tree");
    expect(wsUrl("/ws")).toBe("ws://localhost:3000/mounted/here/ws");
  });

  it("targets loopback when the desktop server is running", async () => {
    h.tauri = true;
    h.status = { running: true, port: 9999, address: "127.0.0.1:9999" };
    const {
      apiUrl,
      getServerEndpoint,
      isServerAvailable,
      resolveServerEndpoint,
      serverPort,
      wsUrl,
    } = await endpointModule();

    await resolveServerEndpoint();

    expect(getServerEndpoint()).toEqual({
      mode: "remote",
      origin: "http://127.0.0.1:9999",
      port: 9999,
    });
    expect(isServerAvailable()).toBe(true);
    expect(serverPort()).toBe(9999);
    expect(apiUrl("/api/agent/engines")).toBe(
      "http://127.0.0.1:9999/api/agent/engines",
    );
    expect(wsUrl("/ws/lsp")).toBe("ws://127.0.0.1:9999/ws/lsp");
  });

  it("goes offline when the desktop server is stopped", async () => {
    h.tauri = true;
    const {
      apiUrl,
      getServerEndpoint,
      isServerAvailable,
      resolveServerEndpoint,
      serverPort,
    } = await endpointModule();

    await resolveServerEndpoint();

    expect(getServerEndpoint()).toEqual({ mode: "offline" });
    expect(isServerAvailable()).toBe(false);
    expect(serverPort()).toBeNull();
    // Offline requests resolve against the asset origin and fail fast there.
    expect(apiUrl("/api/sessions")).toBe("/api/sessions");
  });

  it("goes offline when the IPC bridge rejects", async () => {
    h.tauri = true;
    h.fail = true;
    const { getServerEndpoint, resolveServerEndpoint } = await endpointModule();

    await resolveServerEndpoint();

    expect(getServerEndpoint()).toEqual({ mode: "offline" });
  });
});
