import { describe, expect, test } from "vitest";
import type { ClientOptions, XtermOptions } from "../index";
import { Xterm } from "../index";
import type { SessionMetadata } from "../protocol/types";

const clientOptions: ClientOptions = {
  rendererType: "dom",
  disableLeaveAlert: false,
  disableResizeOverlay: false,
  enableZmodem: false,
  enableTrzsz: false,
  enableSixel: false,
  unicodeVersion: "11",
  isWindows: false,
  trzszDragInitTimeout: 0,
  closeOnDisconnect: false,
};

const options: XtermOptions = {
  wsUrl: "ws://127.0.0.1:1/ws",
  tokenUrl: "/token",
  flowControl: { limit: 1000, highWater: 800, lowWater: 200 },
  clientOptions,
  termOptions: {},
};

function makeFrame(prefix: string, payload: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(payload);
  const frame = new Uint8Array(1 + bytes.length);
  frame[0] = prefix.charCodeAt(0);
  frame.set(bytes, 1);
  return frame.buffer;
}

describe("SESSION_META frame dispatch", () => {
  test("';' frames reach the session metadata callback", () => {
    const xterm = new Xterm(options, () => {});
    const seen: SessionMetadata[] = [];
    xterm.setSessionMetadataCallback((metadata) => seen.push(metadata));

    (
      xterm as unknown as { onSocketData(ev: { data: ArrayBuffer }): void }
    ).onSocketData({
      data: makeFrame(
        ";",
        '{"cwd":"/workspace/project","git_branch":"main","git_commit":"abc123"}',
      ),
    });

    expect(seen).toEqual([
      {
        cwd: "/workspace/project",
        git_branch: "main",
        git_commit: "abc123",
        shell: null,
      },
    ]);
  });

  test("malformed ';' frames do not invoke the callback", () => {
    const xterm = new Xterm(options, () => {});
    const seen: SessionMetadata[] = [];
    xterm.setSessionMetadataCallback((metadata) => seen.push(metadata));

    (
      xterm as unknown as { onSocketData(ev: { data: ArrayBuffer }): void }
    ).onSocketData({ data: makeFrame(";", "not json") });

    expect(seen).toEqual([]);
  });

  test("Blob frames are decoded in message order", async () => {
    const xterm = new Xterm(options, () => {});
    const seen: SessionMetadata[] = [];
    xterm.setSessionMetadataCallback((metadata) => seen.push(metadata));

    const internals = xterm as unknown as {
      onSocketData(ev: { data: Blob }): void;
      pendingBlobFrames: Promise<void>;
    };
    // WebKit can deliver binary frames as Blobs even with binaryType set.
    internals.onSocketData({
      data: new Blob([
        makeFrame(";", '{"cwd":"/one","git_branch":null,"git_commit":null}'),
      ]),
    });
    internals.onSocketData({
      data: new Blob([
        makeFrame(";", '{"cwd":"/two","git_branch":null,"git_commit":null}'),
      ]),
    });
    await internals.pendingBlobFrames;

    expect(seen.map((metadata) => metadata.cwd)).toEqual(["/one", "/two"]);
  });

  test("no callback registered is a no-op", () => {
    const xterm = new Xterm(options, () => {});
    expect(() =>
      (
        xterm as unknown as { onSocketData(ev: { data: ArrayBuffer }): void }
      ).onSocketData({
        data: makeFrame(
          ";",
          '{"cwd":null,"git_branch":null,"git_commit":null}',
        ),
      }),
    ).not.toThrow();
  });
});
