import type {
  InputRequest,
  MessageItem,
  MessageRequest,
  QuickPickItem,
  QuickPickRequest,
  WindowCancellation,
} from "@ttyx/extension-host";
import { describe, expect, it, vi } from "vitest";

import { createExtensionWindowService } from "./windowService";

const messageRequest = (
  overrides: Partial<MessageRequest> = {},
): MessageRequest => ({
  severity: "info",
  message: "Reload the window?",
  detail: null,
  modal: false,
  source: "publisher.vim",
  items: [],
  ...overrides,
});

const messageItem: MessageItem = {
  handle: 7,
  title: "Reload",
  isCloseAffordance: false,
};

const quickPickRequest = (
  overrides: Partial<QuickPickRequest> = {},
): QuickPickRequest => ({
  title: "Go to file",
  placeHolder: null,
  prompt: null,
  matchOnDescription: false,
  matchOnDetail: false,
  ignoreFocusLost: false,
  canPickMany: false,
  ...overrides,
});

const quickPickItem = (handle: number, label: string): QuickPickItem => ({
  handle,
  label,
  description: null,
  detail: null,
  picked: false,
  alwaysShow: false,
  separator: false,
});

const inputRequest = (overrides: Partial<InputRequest> = {}): InputRequest => ({
  title: "Name",
  value: "",
  valueSelection: null,
  prompt: null,
  placeHolder: "a name",
  password: false,
  ignoreFocusLost: false,
  ...overrides,
});

function cancellation(): WindowCancellation & { cancel: () => void } {
  const listeners: Array<() => void> = [];
  return {
    cancelled: false,
    onCancelled: (listener) => listeners.push(listener),
    cancel: () => {
      for (const listener of listeners) listener();
    },
  };
}

describe("extension window service", () => {
  it("answers every prompt as dismissed while no surface is mounted", async () => {
    const service = createExtensionWindowService();

    expect(await service.port.showMessage(messageRequest())).toBeUndefined();
    const session = service.port.showQuickPick(quickPickRequest());
    session.setItems([quickPickItem(1, "a.txt")]);
    session.setError("late");
    expect(await session.result).toBeUndefined();
    expect(await service.port.showInput(inputRequest())).toBeUndefined();
    expect(service.getSnapshot().prompts).toEqual([]);
  });

  it("shows a message and answers it with the item the surface chose", async () => {
    const service = createExtensionWindowService();
    service.mount();

    const answer = service.port.showMessage(
      messageRequest({ items: [messageItem] }),
    );

    expect(service.getSnapshot().prompts).toEqual([
      {
        id: 1,
        kind: "message",
        request: messageRequest({ items: [messageItem] }),
      },
    ]);
    service.answerMessage(1, messageItem);

    expect(await answer).toEqual(messageItem);
    expect(service.getSnapshot().prompts).toEqual([]);
  });

  it("answers a dismissed message with nothing", async () => {
    const service = createExtensionWindowService();
    service.mount();

    const answer = service.port.showMessage(messageRequest());
    service.answerMessage(1, undefined);

    expect(await answer).toBeUndefined();
  });

  it("shows a quick pick, then the items and the error the extension sends", async () => {
    const service = createExtensionWindowService();
    service.mount();

    const session = service.port.showQuickPick(quickPickRequest());
    const items = [quickPickItem(1, "a.txt"), quickPickItem(2, "b.txt")];
    session.setItems(items);
    session.setError("the extension could not read the workspace");

    expect(service.getSnapshot().prompts).toEqual([
      {
        id: 1,
        kind: "quickPick",
        request: quickPickRequest(),
        items,
        error: "the extension could not read the workspace",
      },
    ]);

    service.answerQuickPick(1, [items[1]]);

    expect(await session.result).toEqual([items[1]]);
    expect(service.getSnapshot().prompts).toEqual([]);
  });

  it("ignores items the extension sends after the user answered", async () => {
    const service = createExtensionWindowService();
    service.mount();

    const session = service.port.showQuickPick(quickPickRequest());
    service.answerQuickPick(1, undefined);
    session.setItems([quickPickItem(1, "late.txt")]);
    session.setError("late");

    expect(await session.result).toBeUndefined();
    expect(service.getSnapshot().prompts).toEqual([]);
  });

  it("shows an input box and answers it with what the surface typed", async () => {
    const service = createExtensionWindowService();
    service.mount();

    const answer = service.port.showInput(inputRequest());

    expect(service.getSnapshot().prompts).toEqual([
      { id: 1, kind: "input", request: inputRequest() },
    ]);
    service.answerInput(1, "a name");

    expect(await answer).toBe("a name");
  });

  it("answers a dismissed input box with nothing", async () => {
    const service = createExtensionWindowService();
    service.mount();

    const answer = service.port.showInput(inputRequest());
    service.answerInput(1, undefined);

    expect(await answer).toBeUndefined();
  });

  it("dismisses a prompt the extension host gave up on", async () => {
    const service = createExtensionWindowService();
    service.mount();
    const token = cancellation();

    const answer = service.port.showMessage(messageRequest(), token);
    const session = service.port.showQuickPick(quickPickRequest(), token);
    const typed = service.port.showInput(inputRequest(), token);
    expect(service.getSnapshot().prompts).toHaveLength(3);

    token.cancel();

    expect(await answer).toBeUndefined();
    expect(await session.result).toBeUndefined();
    expect(await typed).toBeUndefined();
    expect(service.getSnapshot().prompts).toEqual([]);
  });

  it("dismisses what is pending when the last surface unmounts", async () => {
    const service = createExtensionWindowService();
    const unmountFirst = service.mount();
    const unmountSecond = service.mount();

    const answer = service.port.showMessage(messageRequest());
    unmountFirst();
    expect(service.getSnapshot().prompts).toHaveLength(1);

    unmountSecond();

    expect(await answer).toBeUndefined();
    expect(service.getSnapshot().prompts).toEqual([]);
  });

  it("answers a prompt only once, and only with its own kind of answer", async () => {
    const service = createExtensionWindowService();
    service.mount();

    const answer = service.port.showMessage(messageRequest());
    service.answerInput(1, "typed into a message");
    service.answerMessage(1, messageItem);
    service.answerMessage(1, undefined);

    expect(await answer).toEqual(messageItem);
  });

  it("ignores an answer to a prompt it does not hold", () => {
    const service = createExtensionWindowService();
    service.mount();

    expect(() => service.answerMessage(42, messageItem)).not.toThrow();
    expect(() => service.answerQuickPick(42, [])).not.toThrow();
    expect(() => service.answerInput(42, "x")).not.toThrow();
  });

  it("tells subscribers about each change until they stop listening", async () => {
    const service = createExtensionWindowService();
    service.mount();
    const listener = vi.fn();
    const unsubscribe = service.subscribe(listener);

    const answer = service.port.showMessage(messageRequest());
    service.answerMessage(1, undefined);
    await answer;
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    service.port.showMessage(messageRequest());
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
