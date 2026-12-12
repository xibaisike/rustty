import { randomBytes, randomUUID } from "node:crypto";
import { createConnection } from "node:net";

import { Wire } from "./wire.js";

const TERMINATOR = "\r\n\r\n";

function authority(host, port) {
  return host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}

function parseControl(buffer) {
  try {
    return JSON.parse(buffer.toString("utf8"));
  } catch {
    return { raw: buffer.toString("utf8") };
  }
}

export async function openWire({
  host,
  port,
  label,
  timeoutMs = 15000,
  query = `reconnectionToken=${randomUUID()}&skipWebSocketFrames=true`,
}) {
  const socket = createConnection({ host, port });
  socket.setNoDelay(true);
  const request =
    `GET /?${query} HTTP/1.1\r\n` +
    `Host: ${authority(host, port)}\r\n` +
    "Connection: Upgrade\r\n" +
    "Upgrade: websocket\r\n" +
    "Sec-WebSocket-Version: 13\r\n" +
    `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}\r\n\r\n`;
  const upgrade = await new Promise((resolve, reject) => {
    let accumulated = Buffer.alloc(0);
    const finish = (settle, value) => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      settle(value);
    };
    const onData = (chunk) => {
      accumulated = accumulated.length
        ? Buffer.concat([accumulated, chunk])
        : Buffer.from(chunk);
      const index = accumulated.indexOf(TERMINATOR, 0, "ascii");
      if (index === -1) return;
      finish(resolve, {
        head: accumulated
          .subarray(0, index + TERMINATOR.length)
          .toString("latin1"),
        rest: accumulated.subarray(index + TERMINATOR.length),
      });
    };
    const onError = (error) =>
      finish(reject, new Error(`${label}: ${error?.message ?? error}`));
    const onClose = () =>
      finish(reject, new Error(`${label}: closed during the upgrade`));
    const timer = setTimeout(() => {
      socket.destroy();
      finish(reject, new Error(`${label}: upgrade timed out`));
    }, timeoutMs);
    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("close", onClose);
    socket.once("connect", () => socket.write(request));
  });
  const statusLine = upgrade.head.split("\r\n")[0];
  if (!/^HTTP\/1\.1 101\b/.test(statusLine)) {
    socket.destroy();
    throw new Error(`${label}: upgrade refused: ${statusLine}`);
  }
  const wire = new Wire(socket, label);
  wire.feed(upgrade.rest);
  return { wire, socket, statusLine, headers: upgrade.head };
}

export async function handshake(
  wire,
  desiredConnectionType,
  args,
  timeoutMs = 15000,
) {
  wire.sendControl({ type: "auth" });
  const sign = parseControl(await wire.next("control", timeoutMs));
  if (sign.type !== "sign")
    throw new Error(`${wire.label}: expected sign, received ${sign.type}`);
  wire.sendControl({
    type: "connectionType",
    signedData: String(sign.signedData ?? ""),
    desiredConnectionType,
    ...(args === undefined ? {} : { args }),
  });
  return parseControl(await wire.next("control", timeoutMs));
}
