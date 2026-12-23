import { NID } from "@ttyx/vscode-protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { createHostRpc } from "../src/rpc.js";
import {
  createServiceDispatch,
  ServiceRegistry,
} from "../src/services/registry.js";
import { UnimplementedCalls } from "../src/services/unimplemented.js";
import { createUnsupportedPolicy } from "../src/services/unsupported.js";
import { createWindowServices } from "../src/services/window/index.js";
import type {
  InputRequest,
  MessageItem,
  MessageRequest,
  QuickPickItem,
  QuickPickRequest,
  QuickPickSession,
  WindowCancellation,
  WindowPort,
} from "../src/services/window/port.js";
import {
  connectHost,
  type Frame,
  REPLY_OK_EMPTY,
  REPLY_OK_JSON,
  REQUEST,
} from "./support/extension-host-peer.js";

class FakePick implements QuickPickSession {
  items: readonly QuickPickItem[] = [];
  readonly errors: string[] = [];
  readonly result: Promise<readonly QuickPickItem[] | undefined>;
  #answer!: (items: readonly QuickPickItem[] | undefined) => void;
  #fail!: (error: unknown) => void;

  constructor(readonly request: QuickPickRequest) {
    this.result = new Promise((resolve, reject) => {
      this.#answer = resolve;
      this.#fail = reject;
    });
  }

  setItems(items: readonly QuickPickItem[]): void {
    this.items = items;
  }

  setError(message: string): void {
    this.errors.push(message);
  }

  answer(items: readonly QuickPickItem[] | undefined): void {
    this.#answer(items);
  }

  fail(error: unknown): void {
    this.#fail(error);
  }
}

class FakeWindow implements WindowPort {
  readonly messages: MessageRequest[] = [];
  readonly inputs: InputRequest[] = [];
  readonly picks: FakePick[] = [];
  readonly cancellations: (WindowCancellation | undefined)[] = [];
  #answerMessage!: (item: MessageItem | undefined) => void;
  #answerInput!: (value: string | undefined) => void;

  showMessage(
    request: MessageRequest,
    cancellation?: WindowCancellation,
  ): Promise<MessageItem | undefined> {
    this.messages.push(request);
    this.cancellations.push(cancellation);
    return new Promise((resolve) => {
      this.#answerMessage = resolve;
    });
  }

  showQuickPick(
    request: QuickPickRequest,
    cancellation?: WindowCancellation,
  ): QuickPickSession {
    const pick = new FakePick(request);
    this.picks.push(pick);
    this.cancellations.push(cancellation);
    return pick;
  }

  showInput(
    request: InputRequest,
    cancellation?: WindowCancellation,
  ): Promise<string | undefined> {
    this.inputs.push(request);
    this.cancellations.push(cancellation);
    return new Promise((resolve) => {
      this.#answerInput = resolve;
    });
  }

  answerMessage(item: MessageItem | undefined): void {
    this.#answerMessage(item);
  }

  answerInput(value: string | undefined): void {
    this.#answerInput(value);
  }
}

let window: FakeWindow;
let services: ReturnType<typeof createWindowServices>;

const call = (
  service: "MainThreadMessageService" | "MainThreadQuickOpen",
  method: string,
  args: unknown[],
  cancellation?: WindowCancellation,
): Promise<unknown> =>
  services.handlers[service][method](
    method,
    args,
    cancellation,
  ) as Promise<unknown>;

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

beforeEach(() => {
  window = new FakeWindow();
  services = createWindowServices({ port: window });
});

describe("message service", () => {
  it("answers with the handle of the item the user chose", async () => {
    const answered = call("MainThreadMessageService", "$showMessage", [
      2,
      "The file changed.",
      {
        modal: true,
        detail: "Reload it?",
        source: { identifier: "pub.ext", label: "Extension" },
      },
      [
        { title: "Reload", handle: 0, isCloseAffordance: false },
        { title: "Close", handle: 1, isCloseAffordance: true },
      ],
    ]);

    expect(window.messages).toEqual([
      {
        severity: "warning",
        message: "The file changed.",
        detail: "Reload it?",
        modal: true,
        source: "Extension",
        items: [
          { handle: 0, title: "Reload", isCloseAffordance: false },
          { handle: 1, title: "Close", isCloseAffordance: true },
        ],
      },
    ]);

    window.answerMessage(window.messages[0].items[1]);

    expect(await answered).toBe(1);
  });

  it("answers nothing when the user dismisses the message", async () => {
    const answered = call("MainThreadMessageService", "$showMessage", [
      3,
      "It failed.",
      {},
      [],
    ]);

    expect(window.messages[0]).toMatchObject({
      severity: "error",
      detail: null,
      modal: false,
      source: null,
      items: [],
    });

    window.answerMessage(undefined);

    expect(await answered).toBeUndefined();
  });

  it("hands the call's cancellation to the port", () => {
    const cancellation: WindowCancellation = {
      cancelled: false,
      onCancelled: () => {},
    };

    void call(
      "MainThreadMessageService",
      "$showMessage",
      [1, "Saved.", {}, []],
      cancellation,
    );

    expect(window.cancellations[0]).toBe(cancellation);
  });

  it("refuses a message it cannot show", async () => {
    await expect(
      call("MainThreadMessageService", "$showMessage", [9, "Saved.", {}, []]),
    ).rejects.toThrow(/severity/);
    await expect(
      call("MainThreadMessageService", "$showMessage", [1, undefined, {}, []]),
    ).rejects.toThrow(/message/);

    expect(window.messages).toEqual([]);
  });
});

describe("quick pick service", () => {
  const items = [
    { label: "first", handle: 0 },
    { type: "separator", label: "group" },
    {
      label: "second",
      handle: 2,
      description: "described",
      detail: "detailed",
      picked: true,
      alwaysShow: true,
    },
  ];

  it("answers with the handle of the item the user picked", async () => {
    const answered = call("MainThreadQuickOpen", "$show", [
      1,
      {
        title: "Pick one",
        placeHolder: "search",
        prompt: "choose",
        matchOnDescription: true,
        matchOnDetail: true,
        ignoreFocusLost: true,
        canPickMany: false,
      },
    ]);

    expect(window.picks[0].request).toEqual({
      title: "Pick one",
      placeHolder: "search",
      prompt: "choose",
      matchOnDescription: true,
      matchOnDetail: true,
      ignoreFocusLost: true,
      canPickMany: false,
    });

    call("MainThreadQuickOpen", "$setItems", [1, items]);

    expect(window.picks[0].items).toEqual([
      {
        handle: 0,
        label: "first",
        description: null,
        detail: null,
        picked: false,
        alwaysShow: false,
        separator: false,
      },
      {
        handle: null,
        label: "group",
        description: null,
        detail: null,
        picked: false,
        alwaysShow: false,
        separator: true,
      },
      {
        handle: 2,
        label: "second",
        description: "described",
        detail: "detailed",
        picked: true,
        alwaysShow: true,
        separator: false,
      },
    ]);

    window.picks[0].answer([window.picks[0].items[2]]);

    expect(await answered).toBe(2);
  });

  it("answers a pick of many with every handle", async () => {
    const answered = call("MainThreadQuickOpen", "$show", [
      1,
      { canPickMany: true },
    ]);
    call("MainThreadQuickOpen", "$setItems", [1, items]);

    window.picks[0].answer([
      window.picks[0].items[0],
      window.picks[0].items[2],
    ]);

    expect(await answered).toEqual([0, 2]);
  });

  it("answers nothing when the user dismisses the pick", async () => {
    const answered = call("MainThreadQuickOpen", "$show", [1, {}]);

    window.picks[0].answer(undefined);

    expect(await answered).toBeUndefined();
  });

  it("reports a failure to produce items", () => {
    void call("MainThreadQuickOpen", "$show", [1, {}]);

    call("MainThreadQuickOpen", "$setError", [1, { message: "boom" }]);
    call("MainThreadQuickOpen", "$setError", [1, {}]);

    expect(window.picks[0].errors).toEqual([
      "boom",
      "the extension could not provide the items to pick from",
    ]);
  });

  it("ignores the calls that follow an answer", async () => {
    const answered = call("MainThreadQuickOpen", "$show", [1, {}]);
    window.picks[0].answer([]);
    await answered;

    expect(() =>
      call("MainThreadQuickOpen", "$setItems", [1, items]),
    ).not.toThrow();
    expect(() =>
      call("MainThreadQuickOpen", "$setError", [1, { message: "late" }]),
    ).not.toThrow();
    expect(window.picks[0].items).toEqual([]);
    expect(window.picks[0].errors).toEqual([]);
  });

  it("refuses a call that names no pick", () => {
    expect(() => call("MainThreadQuickOpen", "$show", [{}, {}])).toThrow(
      /quick pick/,
    );
    expect(() => call("MainThreadQuickOpen", "$setItems", ["1", []])).toThrow(
      /quick pick/,
    );

    expect(window.picks).toEqual([]);
  });

  it("answers an input box with what the user typed", async () => {
    const answered = call("MainThreadQuickOpen", "$input", [
      {
        title: "Name",
        value: "old",
        valueSelection: [1, 3],
        prompt: "Type a name",
        placeHolder: "name",
        password: true,
        ignoreFocusOut: true,
      },
      false,
    ]);

    expect(window.inputs).toEqual([
      {
        title: "Name",
        value: "old",
        valueSelection: [1, 3],
        prompt: "Type a name",
        placeHolder: "name",
        password: true,
        ignoreFocusLost: true,
      },
    ]);

    window.answerInput("new");

    expect(await answered).toBe("new");
  });

  it("answers nothing when the user dismisses the input box", async () => {
    const answered = call("MainThreadQuickOpen", "$input", [{}, false]);

    expect(window.inputs[0]).toEqual({
      title: null,
      value: "",
      valueSelection: null,
      prompt: null,
      placeHolder: null,
      password: false,
      ignoreFocusLost: false,
    });

    window.answerInput(undefined);

    expect(await answered).toBeUndefined();
  });

  it("answers over the call protocol", async () => {
    const { host, peer } = connectHost();
    const registry = new ServiceRegistry();
    createHostRpc(
      host,
      createServiceDispatch(
        registry,
        createUnsupportedPolicy(new UnimplementedCalls()),
      ),
    );
    registry.implement("MainThreadMessageService", {
      ...services.handlers.MainThreadMessageService,
    });
    registry.implement("MainThreadQuickOpen", {
      ...services.handlers.MainThreadQuickOpen,
    });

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
        if (frame.type === REQUEST) peer.replyEmpty(frame.requestId);
        else replies.push(frame);
      }
    })();

    const messageId = peer.request(
      NID.MainThreadMessageService,
      "$showMessage",
      [
        1,
        "Saved.",
        {},
        [{ title: "Open", handle: 0, isCloseAffordance: false }],
      ],
    );
    await waitFor(() => window.messages[0]);
    window.answerMessage(window.messages[0].items[0]);
    const messageReply = await waitFor(() =>
      replies.find(
        (frame) =>
          frame.requestId === messageId && frame.type === REPLY_OK_JSON,
      ),
    );

    const dismissedId = peer.request(
      NID.MainThreadMessageService,
      "$showMessage",
      [1, "Saved.", {}, []],
    );
    await waitFor(() => window.messages[1]);
    window.answerMessage(undefined);
    const dismissedReply = await waitFor(() =>
      replies.find(
        (frame) =>
          frame.requestId === dismissedId && frame.type === REPLY_OK_EMPTY,
      ),
    );

    const inputId = peer.request(NID.MainThreadQuickOpen, "$input", [
      {},
      false,
    ]);
    await waitFor(() => window.inputs[0]);
    window.answerInput("typed");
    const inputReply = await waitFor(() =>
      replies.find(
        (frame) => frame.requestId === inputId && frame.type === REPLY_OK_JSON,
      ),
    );
    running = false;

    expect(messageReply.type).toBe(REPLY_OK_JSON);
    expect(dismissedReply.type).toBe(REPLY_OK_EMPTY);
    expect(inputReply.type).toBe(REPLY_OK_JSON);
  });
});
