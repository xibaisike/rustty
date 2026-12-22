import type { ExtensionRoots } from "@ttyx/extension-host";
import type { ExtensionScan } from "@ttyx/vscode/browser";

import {
  type LoadExtensionIconThemesOptions,
  loadExtensionIconThemes,
} from "../extensionHost/iconThemes";
import type { IconThemeRecord } from "../utils/themeApi";

/**
 * Model — owns the icon themes installed extensions contribute through
 * `contributes.iconThemes`. The extension hosts hand it every scan they
 * publish; each new scan aborts the previous load and replaces the registry
 * with the themes its extensions currently contribute.
 *
 * Imports nothing from React and keeps the network loader injectable.
 */

export type ExtensionIconThemeStatus = "idle" | "loading" | "ready";

export interface ExtensionIconThemeSnapshot {
  readonly status: ExtensionIconThemeStatus;
  readonly iconThemes: readonly IconThemeRecord[];
}

export type ExtensionIconThemeLoader = (
  scan: ExtensionScan,
  roots: ExtensionRoots,
  options: LoadExtensionIconThemesOptions,
) => Promise<IconThemeRecord[]>;

const IDLE: ExtensionIconThemeSnapshot = {
  status: "idle",
  iconThemes: [],
};

export class ExtensionIconThemeModel {
  private readonly listeners = new Set<() => void>();
  private snapshot: ExtensionIconThemeSnapshot = IDLE;
  private scan: ExtensionScan | null = null;
  private rootsKey = "";
  private generation = 0;
  private controller: AbortController | null = null;
  private inflight: Promise<void> | null = null;

  constructor(
    private readonly loader: ExtensionIconThemeLoader = loadExtensionIconThemes,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ExtensionIconThemeSnapshot => this.snapshot;

  /**
   * Makes the registry follow one scan. Calling it with the same scan object
   * and roots is a no-op; a new scan reloads every contributed theme.
   */
  sync(scan: ExtensionScan | null, roots: ExtensionRoots = {}): Promise<void> {
    const rootsKey = `${roots.extensionsRoot ?? ""}\0${roots.builtinRoot ?? ""}`;
    if (scan === this.scan && rootsKey === this.rootsKey) {
      return this.inflight ?? Promise.resolve();
    }
    this.scan = scan;
    this.rootsKey = rootsKey;
    this.controller?.abort();
    const generation = ++this.generation;
    if (scan === null) {
      this.controller = null;
      this.inflight = null;
      this.publish(IDLE);
      return Promise.resolve();
    }

    const controller = new AbortController();
    this.controller = controller;
    this.publish({ status: "loading", iconThemes: this.snapshot.iconThemes });
    const run = (async () => {
      try {
        const iconThemes = await this.loader(scan, roots, {
          signal: controller.signal,
        });
        if (generation !== this.generation) return;
        this.publish({ status: "ready", iconThemes });
      } catch {
        if (generation !== this.generation) return;
        this.publish({ status: "ready", iconThemes: [] });
      } finally {
        if (generation === this.generation) this.inflight = null;
      }
    })();
    this.inflight = run;
    return run;
  }

  __installForTests(iconThemes: readonly IconThemeRecord[] | null): void {
    this.generation += 1;
    this.controller?.abort();
    this.controller = null;
    this.inflight = null;
    this.scan = null;
    this.rootsKey = "";
    this.publish(
      iconThemes === null
        ? IDLE
        : { status: "ready", iconThemes: [...iconThemes] },
    );
  }

  private publish(next: ExtensionIconThemeSnapshot): void {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}

/** The app-wide extension icon-theme model. */
export const extensionIconThemeModel = new ExtensionIconThemeModel();

/** Test seam: synchronously install extension icon themes (or clear). */
export function __installExtensionIconThemesForTests(
  iconThemes: readonly IconThemeRecord[] | null,
): void {
  extensionIconThemeModel.__installForTests(iconThemes);
}

/** Test seam: return the singleton to its pre-scan idle state. */
export function __resetExtensionIconThemesForTests(): void {
  extensionIconThemeModel.__installForTests(null);
}
