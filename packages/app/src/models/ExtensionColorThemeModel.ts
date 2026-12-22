import type { ExtensionRoots } from "@ttyx/extension-host";
import type { ExtensionScan } from "@ttyx/vscode/browser";

import {
  type ExtensionColorTheme,
  type LoadExtensionColorThemesOptions,
  loadExtensionColorThemes,
} from "../extensionHost/colorThemes";

/**
 * Model — owns the VS Code color themes installed extensions contribute
 * through `contributes.themes`. The extension hosts hand it every scan they
 * publish; each new scan aborts the previous load and replaces the registry
 * with the themes its extensions currently contribute.
 *
 * Imports nothing from React and keeps the network loader injectable.
 */

export type ExtensionColorThemeStatus = "idle" | "loading" | "ready";

export interface ExtensionColorThemeSnapshot {
  readonly status: ExtensionColorThemeStatus;
  readonly themes: readonly ExtensionColorTheme[];
}

export type ExtensionColorThemeLoader = (
  scan: ExtensionScan,
  roots: ExtensionRoots,
  options: LoadExtensionColorThemesOptions,
) => Promise<ExtensionColorTheme[]>;

const IDLE: ExtensionColorThemeSnapshot = {
  status: "idle",
  themes: [],
};

export class ExtensionColorThemeModel {
  private readonly listeners = new Set<() => void>();
  private snapshot: ExtensionColorThemeSnapshot = IDLE;
  private scan: ExtensionScan | null = null;
  private rootsKey = "";
  private generation = 0;
  private controller: AbortController | null = null;
  private inflight: Promise<void> | null = null;

  constructor(
    private readonly loader: ExtensionColorThemeLoader = loadExtensionColorThemes,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ExtensionColorThemeSnapshot => this.snapshot;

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
    this.publish({ status: "loading", themes: this.snapshot.themes });
    const run = (async () => {
      try {
        const themes = await this.loader(scan, roots, {
          signal: controller.signal,
        });
        if (generation !== this.generation) return;
        this.publish({ status: "ready", themes });
      } catch {
        if (generation !== this.generation) return;
        this.publish({ status: "ready", themes: [] });
      } finally {
        if (generation === this.generation) this.inflight = null;
      }
    })();
    this.inflight = run;
    return run;
  }

  __installForTests(themes: readonly ExtensionColorTheme[] | null): void {
    this.generation += 1;
    this.controller?.abort();
    this.controller = null;
    this.inflight = null;
    this.scan = null;
    this.rootsKey = "";
    this.publish(
      themes === null ? IDLE : { status: "ready", themes: [...themes] },
    );
  }

  private publish(next: ExtensionColorThemeSnapshot): void {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}

/** The app-wide extension color-theme model. */
export const extensionColorThemeModel = new ExtensionColorThemeModel();

/** Test seam: synchronously install extension color themes (or clear). */
export function __installExtensionColorThemesForTests(
  themes: readonly ExtensionColorTheme[] | null,
): void {
  extensionColorThemeModel.__installForTests(themes);
}

/** Test seam: return the singleton to its pre-scan idle state. */
export function __resetExtensionColorThemesForTests(): void {
  extensionColorThemeModel.__installForTests(null);
}
