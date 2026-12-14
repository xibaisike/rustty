import { describe, expect, it, vi } from "vitest";

import { WebSocketLspTransport } from "../transport";
import { MockSocket } from "./testSupport";

function setup() {
  const socket = new MockSocket();
  const onControl = vi.fn();
  const transport = new WebSocketLspTransport(socket, onControl);
  return { socket, onControl, transport };
}

describe("WebSocketLspTransport", () => {
  it("serializes outgoing messages as JSON text frames", () => {
    const { socket, transport } = setup();
    transport.send({ jsonrpc: "2.0", id: 1, method: "initialize" });
    expect(socket.sent).toEqual([
      '{"jsonrpc":"2.0","id":1,"method":"initialize"}',
    ]);
  });

  it("routes JSON-RPC frames to message listeners only", () => {
    const { socket, onControl, transport } = setup();
    const listener = vi.fn();
    transport.onMessage(listener);

    socket.frame({ jsonrpc: "2.0", id: 2, result: null });
    socket.ready("/srv/root", "/srv/file-root");
    socket.frame({ type: "exit", code: 0, signal: null, stderr: "" });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({
      jsonrpc: "2.0",
      id: 2,
      result: null,
    });
    // Control envelopes are the session manager's, never the client's.
    expect(onControl).toHaveBeenCalledTimes(2);
    expect(onControl.mock.calls[1][0]).toMatchObject({ type: "exit" });
  });

  it("routes log frames to the session manager, never to the client", () => {
    const { socket, onControl, transport } = setup();
    const listener = vi.fn();
    transport.onMessage(listener);

    socket.log("warning: unused variable\n");
    socket.frame({ jsonrpc: "2.0", id: 7, result: null });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(onControl).toHaveBeenCalledTimes(1);
    expect(onControl).toHaveBeenCalledWith({
      type: "log",
      stream: "stderr",
      text: "warning: unused variable\n",
    });
  });

  it("drops malformed and non-string frames", () => {
    const { socket, onControl, transport } = setup();
    const listener = vi.fn();
    transport.onMessage(listener);

    socket.onmessage?.({ data: "not json" });
    socket.onmessage?.({ data: undefined });
    socket.onmessage?.({ data: JSON.stringify(null) });
    socket.onmessage?.({ data: JSON.stringify({ neither: true }) });

    expect(listener).not.toHaveBeenCalled();
    expect(onControl).not.toHaveBeenCalled();
  });

  it("fires close listeners once on socket close and on socket error", () => {
    const { socket, transport } = setup();
    const onClose = vi.fn();
    transport.onClose(onClose);

    socket.drop();
    socket.fail();
    expect(onClose).toHaveBeenCalledTimes(1);

    const second = setup();
    second.transport.onClose(onClose);
    second.socket.fail();
    second.socket.drop();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("stops delivering events after a listener is disposed", () => {
    const { socket, transport } = setup();
    const listener = vi.fn();
    const subscription = transport.onMessage(listener);
    subscription.dispose();
    socket.frame({ jsonrpc: "2.0", id: 1, result: null });
    expect(listener).not.toHaveBeenCalled();
  });

  it("detach cuts the socket handlers and ignores later frames/sends", () => {
    const { socket, onControl, transport } = setup();
    const listener = vi.fn();
    transport.onMessage(listener);
    transport.detach();

    expect(socket.detached).toBe(true);
    socket.frame({ jsonrpc: "2.0", id: 1, result: null });
    transport.send({ jsonrpc: "2.0", id: 2, method: "shutdown" });

    expect(listener).not.toHaveBeenCalled();
    expect(onControl).not.toHaveBeenCalled();
    expect(socket.sent).toEqual([]);
    // detach must not close the socket; the session manager owns that.
    expect(socket.closeCalls).toEqual([]);
  });
});
