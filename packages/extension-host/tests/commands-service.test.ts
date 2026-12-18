import {
  decodeUtf8,
  NID,
  type Rpc,
  SerializableObjectWithBuffers,
} from "@ttyx/vscode-protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { createHostRpc } from "../src/rpc.js";
import {
  type CommandsServices,
  createCommandsServices,
} from "../src/services/commands/index.js";
import type { CommandsPort } from "../src/services/commands/port.js";
import {
  createServiceDispatch,
  ServiceRegistry,
} from "../src/services/registry.js";
import { UnimplementedCalls } from "../src/services/unimplemented.js";
import { createUnsupportedPolicy } from "../src/services/unsupported.js";
import {
  ACKNOWLEDGED,
  connectHost,
  type DecodedRequest,
  decodeMixedRequest,
  decodeRequest,
  type FakeExtensionHost,
  MIXED_ARGS,
  REPLY_ERR,
  REPLY_OK_EMPTY,
  REPLY_OK_JSON,
  REQUEST,
} from "./support/extension-host-peer.js";

class FakeCommands implements CommandsPort {
  readonly ran: { id: string; args: readonly unknown[] }[] = [];
  /** The commands the port supports without listing them. */
  readonly supported = new Set<string>();

  constructor(
    private readonly ids: readonly string[] = ["ttyx.save", "ttyx.type"],
  ) {}

  list(): readonly string[] {
    return this.ids;
  }

  supports(id: string): boolean {
    return this.supported.has(id);
  }

  async execute(id: string, args: readonly unknown[]): Promise<unknown> {
    this.ran.push({ id, args });
    return `ran ${id}`;
  }
}

/** A host that records the calls the service makes instead of sending them. */
function stubRpc(result: unknown = "ran in the extension host"): {
  rpc: Rpc;
  calls: DecodedRequest[];
} {
  const calls: DecodedRequest[] = [];
  const rpc = {
    call: (nid: number, method: string, args: unknown) => {
      calls.push({ nid, method, args });
      return Promise.resolve(result);
    },
  } as unknown as Rpc;
  return { rpc, calls };
}

let port: FakeCommands;
let services: CommandsServices;
let calls: DecodedRequest[];

const call = (method: string, args: unknown[]): unknown =>
  services.handlers.MainThreadCommands[method](method, args, undefined);

beforeEach(() => {
  port = new FakeCommands();
  const stub = stubRpc();
  calls = stub.calls;
  services = createCommandsServices({ port, rpc: stub.rpc });
});

/** A host over a wire, with the command service implemented on it. */
function wiredHost() {
  const { host, peer } = connectHost();
  const registry = new ServiceRegistry();
  const wirePort = new FakeCommands();
  const wireServices = createCommandsServices({
    port: wirePort,
    rpc: createHostRpc(
      host,
      createServiceDispatch(
        registry,
        createUnsupportedPolicy(new UnimplementedCalls()),
      ),
    ),
  });
  registry.implement("MainThreadCommands", {
    ...wireServices.handlers.MainThreadCommands,
  });
  return { peer, port: wirePort, services: wireServices };
}

/** The activation call the service makes before it runs a command. */
async function answerActivation(
  peer: FakeExtensionHost,
  id: string,
): Promise<void> {
  const frame = await peer.nextFrame();
  expect(frame.type).toBe(REQUEST);
  expect(decodeRequest(frame)).toEqual({
    nid: NID.ExtHostExtensionService,
    method: "$activateByEvent",
    args: [`onCommand:${id}`],
  });
  peer.replyEmpty(frame.requestId);
}

describe("command service", () => {
  it("lists the commands ttyx implements and the ones extensions register", () => {
    call("$registerCommand", ["pub.ext.run"]);
    call("$registerCommand", ["pub.ext.other"]);
    call("$registerCommand", ["ttyx.save"]);

    expect(call("$getCommands", [])).toEqual([
      "ttyx.save",
      "ttyx.type",
      "pub.ext.run",
      "pub.ext.other",
    ]);

    call("$unregisterCommand", ["pub.ext.other"]);

    expect(call("$getCommands", [])).toEqual([
      "ttyx.save",
      "ttyx.type",
      "pub.ext.run",
    ]);
  });

  it("refuses a call that names no command", async () => {
    expect(() => call("$registerCommand", [])).toThrow(/names no command/);
    expect(() => call("$registerCommand", [42])).toThrow(/names no command/);
    expect(() => call("$unregisterCommand", [""])).toThrow(/names no command/);
    expect(() => call("$fireCommandActivationEvent", [])).toThrow(
      /names no command/,
    );
    await expect(call("$executeCommand", [])).rejects.toThrow(
      /names no command/,
    );
    await expect(services.execute("")).rejects.toThrow(/names no command/);

    expect(calls).toEqual([]);
    expect(port.ran).toEqual([]);
  });

  it("runs a command an extension registered in the extension host", async () => {
    call("$registerCommand", ["pub.ext.run"]);

    await expect(services.execute("pub.ext.run", [1, "two"])).resolves.toBe(
      "ran in the extension host",
    );

    expect(calls).toEqual([
      {
        nid: NID.ExtHostExtensionService,
        method: "$activateByEvent",
        args: ["onCommand:pub.ext.run"],
      },
      {
        nid: NID.ExtHostCommands,
        method: "$executeContributedCommand",
        args: ["pub.ext.run", 1, "two"],
      },
    ]);
    expect(port.ran).toEqual([]);
  });

  it("runs a command ttyx implements when the extension host executes it", async () => {
    await expect(
      call("$executeCommand", ["ttyx.save", [1, 2], false]),
    ).resolves.toBe("ran ttyx.save");

    expect(port.ran).toEqual([{ id: "ttyx.save", args: [1, 2] }]);
    expect(calls).toEqual([
      {
        nid: NID.ExtHostExtensionService,
        method: "$activateByEvent",
        args: ["onCommand:ttyx.save"],
      },
    ]);
  });

  it("runs a contributed command the extension host asks for", async () => {
    call("$registerCommand", ["pub.ext.run"]);

    await expect(
      call("$executeCommand", ["pub.ext.run", ["x"], false]),
    ).resolves.toBe("ran in the extension host");

    expect(calls).toEqual([
      {
        nid: NID.ExtHostExtensionService,
        method: "$activateByEvent",
        args: ["onCommand:pub.ext.run"],
      },
      {
        nid: NID.ExtHostCommands,
        method: "$executeContributedCommand",
        args: ["pub.ext.run", "x"],
      },
    ]);
    expect(port.ran).toEqual([]);
  });

  it("activates the extensions that declare the command before it runs", async () => {
    const made: DecodedRequest[] = [];
    let release!: () => void;
    const activated = new Promise<void>((resolve) => {
      release = resolve;
    });
    const rpc = {
      call: (nid: number, method: string, args: unknown) => {
        made.push({ nid, method, args });
        return method === "$activateByEvent"
          ? activated.then(() => undefined)
          : Promise.resolve("ran in the extension host");
      },
    } as unknown as Rpc;
    const gating = createCommandsServices({ port, rpc });
    gating.handlers.MainThreadCommands.$registerCommand(
      "$registerCommand",
      ["pub.ext.run"],
      undefined,
    );

    const running = gating.execute("pub.ext.run", [1]);

    // The command has not run: the extension host is still activating.
    expect(made).toEqual([
      {
        nid: NID.ExtHostExtensionService,
        method: "$activateByEvent",
        args: ["onCommand:pub.ext.run"],
      },
    ]);
    expect(port.ran).toEqual([]);

    release();

    await expect(running).resolves.toBe("ran in the extension host");
    expect(made.map((entry) => entry.method)).toEqual([
      "$activateByEvent",
      "$executeContributedCommand",
    ]);
  });

  it("asks for an activation event once, however often the command runs", async () => {
    call("$registerCommand", ["pub.ext.run"]);

    await services.execute("pub.ext.run");
    await services.execute("pub.ext.run");

    expect(
      calls.filter((entry) => entry.method === "$activateByEvent"),
    ).toHaveLength(1);
    expect(
      calls.filter((entry) => entry.method === "$executeContributedCommand"),
    ).toHaveLength(2);
  });

  it("asks again after an activation that failed", async () => {
    let attempts = 0;
    const rpc = {
      call: (_nid: number, method: string) => {
        if (method !== "$activateByEvent") return Promise.resolve("ran");
        attempts += 1;
        return attempts === 1
          ? Promise.reject(new Error("the extension host refused to activate"))
          : Promise.resolve(undefined);
      },
    } as unknown as Rpc;
    const retrying = createCommandsServices({ port, rpc });

    await expect(retrying.execute("ttyx.save")).rejects.toThrow(/refused/);
    expect(port.ran).toEqual([]);

    await expect(retrying.execute("ttyx.save")).resolves.toBe("ran ttyx.save");
    expect(port.ran).toEqual([{ id: "ttyx.save", args: [] }]);
  });

  it("starts activation when the extension host fires a command activation event", () => {
    expect(
      call("$fireCommandActivationEvent", ["pub.ext.run"]),
    ).toBeUndefined();

    // The extension host runs its own command next, so this call neither runs
    // the command nor waits for the activation it started.
    expect(calls).toEqual([
      {
        nid: NID.ExtHostExtensionService,
        method: "$activateByEvent",
        args: ["onCommand:pub.ext.run"],
      },
    ]);
    expect(port.ran).toEqual([]);
  });

  it("fails a command the host does not implement, naming it", async () => {
    await expect(
      call("$executeCommand", ["workbench.action.files.save", [], false]),
    ).rejects.toThrow(/workbench\.action\.files\.save/);
    await expect(
      services.execute("workbench.action.files.save"),
    ).rejects.toThrow(/is not implemented by the ttyx extension host/);

    expect(port.ran).toEqual([]);
    expect(calls).toEqual([
      {
        nid: NID.ExtHostExtensionService,
        method: "$activateByEvent",
        args: ["onCommand:workbench.action.files.save"],
      },
    ]);
  });

  it("runs a command the port supports without listing it", async () => {
    port.supported.add("editor.action.wordHighlight.trigger");

    await expect(
      services.execute("editor.action.wordHighlight.trigger"),
    ).resolves.toBe("ran editor.action.wordHighlight.trigger");

    expect(port.ran).toEqual([
      { id: "editor.action.wordHighlight.trigger", args: [] },
    ]);
  });

  it("records a context key the extension host sets", async () => {
    await expect(
      call("$executeCommand", ["_setContext", ["vim.mode", "normal"], false]),
    ).resolves.toBeUndefined();
    await expect(
      services.execute("_setContext", ["vim.active", true]),
    ).resolves.toBeUndefined();

    expect(services.contextKeys()).toEqual(
      new Map<string, unknown>([
        ["vim.mode", "normal"],
        ["vim.active", true],
      ]),
    );
    // A context key names no command: no extension is activated for it and
    // ttyx's own commands are left alone.
    expect(calls).toEqual([]);
    expect(port.ran).toEqual([]);
  });

  it("refuses a context key call that names no key", async () => {
    await expect(
      call("$executeCommand", ["_setContext", ["", true], false]),
    ).rejects.toThrow(/names no context key/);
    await expect(services.execute("_setContext", [42, true])).rejects.toThrow(
      /names no context key/,
    );

    expect(services.contextKeys()).toEqual(new Map());
  });

  it("answers over the call protocol, and runs a contributed command in the extension host", async () => {
    const { peer, port: wirePort, services: wireServices } = wiredHost();

    peer.request(NID.MainThreadCommands, "$registerCommand", ["pub.ext.run"]);
    expect((await peer.nextFrame()).type).toBe(ACKNOWLEDGED);
    expect((await peer.nextFrame()).type).toBe(REPLY_OK_EMPTY);

    peer.request(NID.MainThreadCommands, "$getCommands", []);
    await peer.nextFrame();
    const listed = await peer.nextFrame();
    expect(listed.type).toBe(REPLY_OK_JSON);
    expect(JSON.parse(decodeUtf8(listed.body, 4))).toEqual([
      "ttyx.save",
      "ttyx.type",
      "pub.ext.run",
    ]);

    const running = wireServices.execute("pub.ext.run", [1, "two"]);
    await answerActivation(peer, "pub.ext.run");
    const forwarded = await peer.nextFrame();
    expect(forwarded.type).toBe(REQUEST);
    expect(decodeRequest(forwarded)).toEqual({
      nid: NID.ExtHostCommands,
      method: "$executeContributedCommand",
      args: ["pub.ext.run", 1, "two"],
    });
    peer.replyJson(forwarded.requestId, { ok: true });

    await expect(running).resolves.toEqual({ ok: true });
    expect(wirePort.ran).toEqual([]);
  });

  it("carries byte arguments and a byte-carrying result over the call protocol", async () => {
    const { peer, services: wireServices } = wiredHost();
    wireServices.handlers.MainThreadCommands.$registerCommand(
      "$registerCommand",
      ["pub.ext.run"],
      undefined,
    );

    const running = wireServices.execute("pub.ext.run", [
      new Uint8Array([1, 2]),
      undefined,
    ]);
    await answerActivation(peer, "pub.ext.run");
    const forwarded = await peer.nextFrame();
    expect(forwarded.type).toBe(MIXED_ARGS);
    const request = decodeMixedRequest(forwarded);
    const args = request.args as unknown[];
    expect(request.method).toBe("$executeContributedCommand");
    expect(args[0]).toBe("pub.ext.run");
    expect([...(args[1] as Uint8Array)]).toEqual([1, 2]);
    expect(args[2]).toBeUndefined();
    peer.replyJsonWithBuffers(forwarded.requestId, {
      text: "hi",
      bytes: new Uint8Array([7, 8]),
    });

    const result = await running;
    expect(result).toBeInstanceOf(SerializableObjectWithBuffers);
    const value = (result as SerializableObjectWithBuffers).value as {
      text: string;
      bytes: Uint8Array;
    };
    expect(value.text).toBe("hi");
    expect([...value.bytes]).toEqual([7, 8]);
  });

  it("reads command arguments that travelled with buffers", async () => {
    const { peer, port: wirePort } = wiredHost();

    peer.requestMixed(NID.MainThreadCommands, "$executeCommand", [
      "ttyx.save",
      new SerializableObjectWithBuffers([{ content: new Uint8Array([4, 5]) }]),
      false,
    ]);
    await peer.nextFrame();
    await answerActivation(peer, "ttyx.save");
    const reply = await peer.nextFrame();

    expect(reply.type).toBe(REPLY_OK_JSON);
    expect(wirePort.ran).toHaveLength(1);
    expect(wirePort.ran[0].id).toBe("ttyx.save");
    const [first] = wirePort.ran[0].args as { content: Uint8Array }[];
    expect([...first.content]).toEqual([4, 5]);
  });

  it("answers an unimplemented command with an error naming it", async () => {
    const { peer } = wiredHost();

    peer.request(NID.MainThreadCommands, "$executeCommand", [
      "workbench.action.files.save",
      [],
      false,
    ]);
    await peer.nextFrame();
    await answerActivation(peer, "workbench.action.files.save");
    const reply = await peer.nextFrame();

    expect(reply.type).toBe(REPLY_ERR);
    expect(JSON.parse(decodeUtf8(reply.body, 4)).message).toContain(
      "workbench.action.files.save",
    );
  });
});
