/**
 * The extension host's window port over ttyx's own prompts (change
 * add-browser-extension-host, task 6.5). A prompt is held here until a surface
 * answers it. Nothing in ttyx shows an extension's message, quick pick or
 * input box yet, so while no surface is mounted a prompt is answered as
 * dismissed rather than rejected: an extension's notification must not fail
 * its activation.
 */

import type {
  InputRequest,
  MessageItem,
  MessageRequest,
  QuickPickItem,
  QuickPickRequest,
  QuickPickSession,
  WindowCancellation,
  WindowPort,
} from "@ttyx/extension-host";

export type ExtensionPrompt =
  | {
      readonly id: number;
      readonly kind: "message";
      readonly request: MessageRequest;
    }
  | {
      readonly id: number;
      readonly kind: "quickPick";
      readonly request: QuickPickRequest;
      readonly items: readonly QuickPickItem[];
      readonly error: string | null;
    }
  | {
      readonly id: number;
      readonly kind: "input";
      readonly request: InputRequest;
    };

export interface ExtensionWindowSnapshot {
  readonly prompts: readonly ExtensionPrompt[];
}

export interface ExtensionWindowService {
  readonly port: WindowPort;
  subscribe(listener: () => void): () => void;
  getSnapshot(): ExtensionWindowSnapshot;
  /** A surface takes the prompts while it is mounted; unmounting dismisses them. */
  mount(): () => void;
  answerMessage(id: number, item: MessageItem | undefined): void;
  answerQuickPick(
    id: number,
    items: readonly QuickPickItem[] | undefined,
  ): void;
  answerInput(id: number, value: string | undefined): void;
}

type Pending =
  | {
      readonly kind: "message";
      readonly settle: (item: MessageItem | undefined) => void;
    }
  | {
      readonly kind: "quickPick";
      readonly settle: (items: readonly QuickPickItem[] | undefined) => void;
    }
  | {
      readonly kind: "input";
      readonly settle: (value: string | undefined) => void;
    };

export function createExtensionWindowService(): ExtensionWindowService {
  const listeners = new Set<() => void>();
  const pending = new Map<number, Pending>();
  let prompts: readonly ExtensionPrompt[] = [];
  let snapshot: ExtensionWindowSnapshot = { prompts };
  let surfaces = 0;
  let nextId = 0;

  const publish = (next: readonly ExtensionPrompt[]): void => {
    prompts = next;
    snapshot = { prompts };
    for (const listener of [...listeners]) listener();
  };

  const open = (prompt: ExtensionPrompt, entry: Pending): void => {
    pending.set(prompt.id, entry);
    publish([...prompts, prompt]);
  };

  /** Forgets a prompt the surface has dealt with. */
  const take = (id: number): void => {
    pending.delete(id);
    publish(prompts.filter((prompt) => prompt.id !== id));
  };

  /** Ends a prompt, answering its caller with nothing — a dismissal. */
  const dismiss = (id: number): void => {
    const entry = pending.get(id);
    if (!entry) return;
    take(id);
    entry.settle(undefined);
  };

  const dismissOn = (id: number, cancellation?: WindowCancellation): void => {
    cancellation?.onCancelled(() => dismiss(id));
  };

  const port: WindowPort = {
    showMessage(request, cancellation) {
      if (surfaces === 0) return Promise.resolve(undefined);
      const id = ++nextId;
      return new Promise<MessageItem | undefined>((resolve) => {
        open(
          { id, kind: "message", request },
          { kind: "message", settle: resolve },
        );
        dismissOn(id, cancellation);
      });
    },

    showQuickPick(request, cancellation): QuickPickSession {
      if (surfaces === 0) {
        return {
          setItems: () => {},
          setError: () => {},
          result: Promise.resolve(undefined),
        };
      }
      const id = ++nextId;
      let settle!: (items: readonly QuickPickItem[] | undefined) => void;
      const result = new Promise<readonly QuickPickItem[] | undefined>(
        (resolve) => {
          settle = resolve;
        },
      );
      open(
        { id, kind: "quickPick", request, items: [], error: null },
        { kind: "quickPick", settle },
      );
      dismissOn(id, cancellation);
      const change = (
        update: (
          prompt: Extract<ExtensionPrompt, { kind: "quickPick" }>,
        ) => ExtensionPrompt,
      ): void => {
        const prompt = prompts.find((candidate) => candidate.id === id);
        if (prompt?.kind !== "quickPick") return;
        publish(
          prompts.map((candidate) =>
            candidate.id === id ? update(prompt) : candidate,
          ),
        );
      };
      return {
        setItems: (items) => change((prompt) => ({ ...prompt, items })),
        setError: (message) =>
          change((prompt) => ({ ...prompt, error: message })),
        result,
      };
    },

    showInput(request, cancellation) {
      if (surfaces === 0) return Promise.resolve(undefined);
      const id = ++nextId;
      return new Promise<string | undefined>((resolve) => {
        open(
          { id, kind: "input", request },
          { kind: "input", settle: resolve },
        );
        dismissOn(id, cancellation);
      });
    },
  };

  return {
    port,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    mount() {
      surfaces += 1;
      return () => {
        surfaces -= 1;
        if (surfaces > 0) return;
        for (const id of [...pending.keys()]) dismiss(id);
      };
    },
    answerMessage(id, item) {
      const entry = pending.get(id);
      if (entry?.kind !== "message") return;
      take(id);
      entry.settle(item);
    },
    answerQuickPick(id, items) {
      const entry = pending.get(id);
      if (entry?.kind !== "quickPick") return;
      take(id);
      entry.settle(items);
    },
    answerInput(id, value) {
      const entry = pending.get(id);
      if (entry?.kind !== "input") return;
      take(id);
      entry.settle(value);
    },
  };
}
