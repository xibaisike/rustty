import { NID, type Rpc } from "@ttyx/vscode-protocol";
import { describe, expect, it } from "vitest";
import type { ConfigurationModel } from "../src/initialization/configuration.js";
import { createHostRpc } from "../src/rpc.js";
import { createConfigurationServices } from "../src/services/configuration/index.js";
import {
  type ConfigurationChangeEvent,
  ConfigurationStore,
} from "../src/services/configuration/store.js";
import {
  createServiceDispatch,
  ServiceRegistry,
} from "../src/services/registry.js";
import { UnimplementedCalls } from "../src/services/unimplemented.js";
import { createUnsupportedPolicy } from "../src/services/unsupported.js";
import type { UriComponents } from "../src/uri.js";
import {
  ACKNOWLEDGED,
  connectHost,
  type DecodedRequest,
  decodeRequest,
  type Frame,
  REPLY_OK_EMPTY,
  REQUEST,
} from "./support/extension-host-peer.js";

interface Push {
  nid: number;
  method: string;
  args: unknown;
}

type Services = ReturnType<typeof setup>["services"];

const folderUri: UriComponents = {
  $mid: 1,
  scheme: "file",
  path: "/workspace",
};

/** A host that records the pushes the service makes instead of sending them. */
function stubRpc(): { rpc: Rpc; pushes: Push[] } {
  const pushes: Push[] = [];
  const rpc = {
    call: (nid: number, method: string, args: unknown) => {
      pushes.push({ nid, method, args });
      return Promise.resolve(undefined);
    },
  } as unknown as Rpc;
  return { rpc, pushes };
}

function setup() {
  const store = new ConfigurationStore({
    initial: {
      defaults: { "vim.useSystemClipboard": false },
      userLocal: { "editor.fontSize": 12 },
      folders: [{ uri: folderUri, values: { "editor.tabSize": 2 } }],
    },
  });
  const { rpc, pushes } = stubRpc();
  const services = createConfigurationServices({ store, rpc });
  return { store, pushes, services };
}

const changes = (pushes: Push[]): Push[] =>
  pushes.filter((push) => push.method === "$acceptConfigurationChanged");

/** The layer of a pushed configuration, as the extension host parses it. */
function modelOf(args: unknown, layer: string): ConfigurationModel {
  const data = (args as [Record<string, unknown>])[0];
  return data[layer] as ConfigurationModel;
}

/** What a layer of a pushed configuration reads back for a key. */
function read(args: unknown, layer: string, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, segment) =>
        node !== null && typeof node === "object"
          ? (node as Record<string, unknown>)[segment]
          : undefined,
      modelOf(args, layer).contents,
    );
}

const changeOf = (push: Push): { keys: string[]; overrides: unknown[] } =>
  (push.args as [unknown, { keys: string[]; overrides: unknown[] }])[1];

const update = (services: Services, args: unknown[]): Promise<void> =>
  services.handlers.MainThreadConfiguration.$updateConfigurationOption(
    "$updateConfigurationOption",
    args,
    undefined,
  ) as Promise<void>;

const remove = (services: Services, args: unknown[]): Promise<void> =>
  services.handlers.MainThreadConfiguration.$removeConfigurationOption(
    "$removeConfigurationOption",
    args,
    undefined,
  ) as Promise<void>;

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

async function waitFor<T>(
  read: () => T | undefined,
  timeoutMs = 1000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error("timed out waiting for a frame");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("configuration service", () => {
  it("returns a value an extension writes to a later read", async () => {
    const { services, pushes } = setup();

    await update(services, [
      2 /* USER */,
      "vim.useSystemClipboard",
      true,
      undefined,
      false,
    ]);

    expect(changes(pushes)).toHaveLength(1);
    const [push] = changes(pushes);
    expect(push.nid).toBe(NID.ExtHostConfiguration);
    expect(read(push.args, "userLocal", "vim.useSystemClipboard")).toBe(true);
    // Every layer the extension host reads is reported again, not only the
    // one the write landed in.
    expect(read(push.args, "defaults", "vim.useSystemClipboard")).toBe(false);
    expect(read(push.args, "userLocal", "editor.fontSize")).toBe(12);
    expect(changeOf(push)).toEqual({
      keys: ["vim.useSystemClipboard"],
      overrides: [],
    });
  });

  it("answers a removal, so a later read returns nothing", async () => {
    const { services, pushes } = setup();

    await remove(services, [2, "editor.fontSize", undefined, false]);

    const [push] = changes(pushes);
    expect(read(push.args, "userLocal", "editor.fontSize")).toBeUndefined();
    expect(changeOf(push)).toEqual({
      keys: ["editor.fontSize"],
      overrides: [],
    });
  });

  it("writes an override under the language the call names", async () => {
    const { services, pushes } = setup();

    await update(services, [
      2,
      "editor.tabSize",
      4,
      { overrideIdentifier: "markdown" },
      false,
    ]);

    const [push] = changes(pushes);
    expect(modelOf(push.args, "userLocal").overrides).toEqual([
      {
        identifiers: ["markdown"],
        keys: ["editor.tabSize"],
        contents: { editor: { tabSize: 4 } },
      },
    ]);
    expect(changeOf(push)).toEqual({
      keys: [],
      overrides: [["markdown", ["editor.tabSize"]]],
    });
  });

  it("scopes a write to the language of the resource when the call asks for one", async () => {
    const store = new ConfigurationStore({});
    const { rpc, pushes } = stubRpc();
    const services = createConfigurationServices({
      store,
      rpc,
      languageOf: (resource) =>
        resource.path?.endsWith(".md") ? "markdown" : null,
    });

    await update(services, [
      5 /* WORKSPACE */,
      "editor.tabSize",
      4,
      { resource: { $mid: 1, scheme: "file", path: "/workspace/a.md" } },
      true,
    ]);

    const [push] = changes(pushes);
    expect(modelOf(push.args, "workspace").overrides).toEqual([
      {
        identifiers: ["markdown"],
        keys: ["editor.tabSize"],
        contents: { editor: { tabSize: 4 } },
      },
    ]);
  });

  it("refuses a write it cannot scope to a language", async () => {
    const { services, pushes } = setup();

    await expect(
      update(services, [
        5,
        "editor.tabSize",
        4,
        { resource: { $mid: 1, scheme: "file", path: "/workspace/a.md" } },
        true,
      ]),
    ).rejects.toThrow(/language/);
    expect(pushes).toEqual([]);
  });

  it("writes into the workspace folder the resource names", async () => {
    const { services, pushes } = setup();

    await update(services, [
      6 /* WORKSPACE_FOLDER */,
      "editor.tabSize",
      8,
      { resource: folderUri },
      false,
    ]);

    const [push] = changes(pushes);
    const data = (push.args as [Record<string, unknown>])[0];
    const folders = data.folders as [UriComponents, ConfigurationModel][];
    expect(folders).toHaveLength(1);
    expect(folders[0][1].contents).toMatchObject({
      editor: { tabSize: 8 },
    });
  });

  it("derives the layer when the call names no target", async () => {
    const { services, pushes } = setup();

    await update(services, [null, "editor.wordWrap", "on", undefined, false]);

    const [push] = changes(pushes);
    expect(read(push.args, "workspace", "editor.wordWrap")).toBe("on");
    expect(read(push.args, "userLocal", "editor.wordWrap")).toBeUndefined();
  });

  it("refuses a target the host does not write, changing nothing", async () => {
    const { services, store, pushes } = setup();
    const before = store.snapshot();

    await expect(
      update(services, [
        7 /* DEFAULT */,
        "editor.fontSize",
        14,
        undefined,
        false,
      ]),
    ).rejects.toThrow(/DEFAULT/);
    await expect(
      update(services, [
        8 /* MEMORY */,
        "editor.fontSize",
        14,
        undefined,
        false,
      ]),
    ).rejects.toThrow(/MEMORY/);
    await expect(
      update(services, [42, "editor.fontSize", 14, undefined, false]),
    ).rejects.toThrow(/unknown configuration target/);
    await expect(
      update(services, [2, "[markdown]", 14, undefined, false]),
    ).rejects.toThrow(/override block/);

    expect(pushes).toEqual([]);
    expect(store.snapshot()).toEqual(before);
  });

  it("reports a change made outside the extension host", async () => {
    const { services, store, pushes } = setup();
    await update(services, [2, "editor.fontSize", 14, undefined, false]);
    pushes.length = 0;

    store.replace({
      defaults: { "vim.useSystemClipboard": false },
      userLocal: { "editor.fontSize": 16 },
      folders: [{ uri: folderUri, values: { "editor.tabSize": 2 } }],
    });
    await settled();

    const [push] = changes(pushes);
    expect(read(push.args, "userLocal", "editor.fontSize")).toBe(16);
    expect(changeOf(push).keys).toEqual(["editor.fontSize"]);
  });

  it("stops reporting outside changes once it is disposed", async () => {
    const { services, store, pushes } = setup();

    services.dispose();
    store.replace({ userLocal: { "editor.fontSize": 16 } });
    await settled();

    expect(pushes).toEqual([]);
  });

  it("tells a subscriber which side made a change", () => {
    const store = new ConfigurationStore({});
    const events: ConfigurationChangeEvent[] = [];
    store.subscribe((event) => events.push(event));

    store.update({ target: 2, key: "editor.fontSize", value: 14 });
    store.replace({ userLocal: { "editor.fontSize": 16 } });

    expect(events).toEqual([
      {
        source: "write",
        change: { keys: ["editor.fontSize"], overrides: [] },
      },
      {
        source: "external",
        change: { keys: ["editor.fontSize"], overrides: [] },
      },
    ]);
  });

  it("answers over the call protocol, reporting the value before the reply", async () => {
    const { host, peer } = connectHost();
    const registry = new ServiceRegistry();
    const store = new ConfigurationStore({});
    const rpc = createHostRpc(
      host,
      createServiceDispatch(
        registry,
        createUnsupportedPolicy(new UnimplementedCalls()),
      ),
    );
    const services = createConfigurationServices({ store, rpc });
    registry.implement(
      "MainThreadConfiguration",
      services.handlers.MainThreadConfiguration,
    );

    const order: string[] = [];
    const pushes: DecodedRequest[] = [];
    const replies: Frame[] = [];
    let running = true;
    void (async () => {
      while (running) {
        let frame: Frame;
        try {
          frame = await peer.nextFrame(20);
        } catch {
          continue;
        }
        if (frame.type === REQUEST) {
          const request = decodeRequest(frame);
          pushes.push(request);
          order.push(request.method);
          peer.replyEmpty(frame.requestId);
        } else {
          replies.push(frame);
          order.push(`type:${frame.type}`);
        }
      }
    })();

    const requestId = peer.request(
      NID.MainThreadConfiguration,
      "$updateConfigurationOption",
      [2, "vim.useSystemClipboard", true, undefined, false],
    );
    const reply = await waitFor(() =>
      replies.find(
        (frame) =>
          frame.requestId === requestId && frame.type === REPLY_OK_EMPTY,
      ),
    );
    running = false;

    // The protocol acknowledges the call first; the new value is reported
    // before the reply, so a read the extension makes next sees it.
    expect(order).toEqual([
      `type:${ACKNOWLEDGED}`,
      "$acceptConfigurationChanged",
      `type:${REPLY_OK_EMPTY}`,
    ]);
    expect(pushes).toHaveLength(1);
    expect(pushes[0].nid).toBe(NID.ExtHostConfiguration);
    expect(read(pushes[0].args, "userLocal", "vim.useSystemClipboard")).toBe(
      true,
    );
    expect(reply.type).toBe(REPLY_OK_EMPTY);
  });
});
