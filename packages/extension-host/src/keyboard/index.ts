/**
 * The keys the hosted extensions take, and the commands those keys run. The
 * keybindings an extension contributes are read from its description — the
 * scan the host was initialized from — and resolved against the context keys
 * the app reports for the surface the key was pressed in plus the keys the
 * extension host itself recorded.
 *
 * Resolution is synchronous, because an editor has to decide before the key
 * reaches it whether the host takes the key at all; running the command is
 * not, and the caller keeps the keys in the order they were pressed.
 */

import { asObject } from "@ttyx/vscode-protocol";

import {
  type Chord,
  chordMatches,
  type HostKeyEvent,
  parseKey,
} from "./keys.js";
import { compileWhen } from "./when.js";

/** What the host's commands service answers the keyboard with. */
export interface HostCommands {
  execute(id: string, args?: readonly unknown[]): Promise<unknown>;
  /** Whether an extension registered the command. */
  contributed(id: string): boolean;
  /** The context keys the extension host recorded. */
  contextKeys(): ReadonlyMap<string, unknown>;
}

/** What a key the hosted extensions take resolves to. */
export type KeyResolution =
  | {
      readonly kind: "command";
      readonly command: string;
      /** The arguments the keybinding itself declares. */
      readonly args: readonly unknown[];
      /** Runs the command in the host that contributed the keybinding. */
      execute(): Promise<unknown>;
    }
  /** The first key of a chord, which runs nothing until the chord completes. */
  | { readonly kind: "pending" };

export interface HostKeyboard {
  /**
   * The command a contributed keybinding runs for the key, or null when no
   * keybinding takes it. `context` holds the keys of the surface the key was
   * pressed in, which win over the keys the extension host recorded.
   */
  resolve(
    event: HostKeyEvent,
    context: Readonly<Record<string, unknown>>,
  ): KeyResolution | null;
  /** Whether a hosted extension registered the command. */
  contributed(id: string): boolean;
  /** Whether one of this host's extensions declares the command. */
  declares(id: string): boolean;
  /** Runs a command in this host. */
  execute(id: string, args?: readonly unknown[]): Promise<unknown>;
}

export interface HostKeyboardOptions {
  /** The extension descriptions this host serves. */
  readonly extensions: readonly unknown[];
  readonly commands: HostCommands;
  /** What `cmd` stands for in a contributed keybinding; the platform decides. */
  readonly commandKey?: "ctrl" | "meta";
}

/** How long the next key of a chord may take to arrive. */
const CHORD_TIMEOUT_MS = 1000;

interface Binding {
  readonly command: string;
  readonly args: readonly unknown[];
  readonly chords: readonly Chord[];
  readonly when: ((lookup: (key: string) => unknown) => boolean) | null;
}

function defaultCommandKey(): "ctrl" | "meta" {
  const platform =
    typeof navigator === "object" && navigator !== null
      ? String((navigator as { platform?: unknown }).platform ?? "")
      : "";
  return /mac|iphone|ipad/i.test(platform) ? "meta" : "ctrl";
}

/** The keybindings the descriptions contribute, in the order they declare them. */
function bindingsOf(
  extensions: readonly unknown[],
  commandKey: "ctrl" | "meta",
): readonly Binding[] {
  const bindings: Binding[] = [];
  for (const extension of extensions) {
    const contributes = asObject(asObject(extension)?.contributes);
    const contributed = contributes?.keybindings;
    if (!Array.isArray(contributed)) continue;
    for (const entry of contributed) {
      const record = asObject(entry);
      if (!record) continue;
      const { command, key, when, args } = record;
      if (typeof command !== "string" || typeof key !== "string") continue;
      const chords = parseKey(key, commandKey);
      if (!chords) continue;
      bindings.push({
        command,
        args: Array.isArray(args) ? (args as readonly unknown[]) : [],
        chords,
        when: typeof when === "string" ? compileWhen(when) : null,
      });
    }
  }
  return bindings;
}

/** The commands the descriptions declare, whether or not a key takes them. */
function declaredCommandsOf(extensions: readonly unknown[]): Set<string> {
  const declared = new Set<string>();
  for (const extension of extensions) {
    const contributes = asObject(asObject(extension)?.contributes);
    const contributed = contributes?.commands;
    if (!Array.isArray(contributed)) continue;
    for (const entry of contributed) {
      const command = asObject(entry)?.command;
      if (typeof command === "string") declared.add(command);
    }
  }
  return declared;
}

export function createKeyboard({
  extensions,
  commands,
  commandKey = defaultCommandKey(),
}: HostKeyboardOptions): HostKeyboard {
  const bindings = bindingsOf(extensions, commandKey);
  const declared = declaredCommandsOf(extensions);
  let progress = new Map<Binding, number>();
  let advancedAt = 0;

  return {
    resolve(event, context) {
      const now = Date.now();
      if (now - advancedAt > CHORD_TIMEOUT_MS) progress = new Map();
      const recorded = commands.contextKeys();
      const lookup = (key: string): unknown =>
        Object.hasOwn(context, key) ? context[key] : recorded.get(key);

      const next = new Map<Binding, number>();
      let match: Binding | null = null;
      for (const binding of bindings) {
        const index = progress.get(binding) ?? 0;
        if (!chordMatches(binding.chords[index], event)) continue;
        if (binding.when !== null && !binding.when(lookup)) continue;
        if (index + 1 === binding.chords.length) {
          match ??= binding;
        } else {
          next.set(binding, index + 1);
        }
      }

      if (match) {
        progress = new Map();
        const { command, args } = match;
        return {
          kind: "command",
          command,
          args,
          execute: () => commands.execute(command, args),
        };
      }
      if (next.size > 0) {
        progress = next;
        advancedAt = now;
        return { kind: "pending" };
      }
      progress = new Map();
      return null;
    },
    contributed: (id) => commands.contributed(id),
    declares: (id) => declared.has(id),
    execute: (id, args) => commands.execute(id, args),
  };
}
