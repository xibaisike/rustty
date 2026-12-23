import type { ExtensionRoots } from "@ttyx/extension-host";
import type { ExtensionScan } from "@ttyx/vscode/browser";

import {
  type LoadProductIconThemesOptions,
  loadExtensionProductIconThemes,
} from "../extensionHost/productIconThemes";
import type { ProductIconThemeRecord } from "../utils/themeApi";

/**
 * Model — owns the product icon themes installed extensions contribute through
 * `contributes.productIconThemes`. The extension hosts hand it every scan they
 * publish; each new scan aborts the previous load and replaces the registry
 * with the themes its extensions currently contribute.
 *
 * Imports nothing from React and keeps the network loader injectable.
 */

export type ProductIconThemeStatus = "idle" | "loading" | "ready";

export interface ProductIconThemeSnapshot {
  readonly status: ProductIconThemeStatus;
  readonly productIconThemes: readonly ProductIconThemeRecord[];
}

export type ProductIconThemeLoader = (
  scan: ExtensionScan,
  roots: ExtensionRoots,
  options: LoadProductIconThemesOptions,
) => Promise<ProductIconThemeRecord[]>;

const IDLE: ProductIconThemeSnapshot = {
  status: "idle",
  productIconThemes: [],
};

export class ProductIconThemeModel {
  private readonly listeners = new Set<() => void>();
  private snapshot: ProductIconThemeSnapshot = IDLE;
  private scan: ExtensionScan | null = null;
  private rootsKey = "";
  private generation = 0;
  private controller: AbortController | null = null;
  private inflight: Promise<void> | null = null;

  constructor(
    private readonly loader: ProductIconThemeLoader = loadExtensionProductIconThemes,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ProductIconThemeSnapshot => this.snapshot;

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
    this.publish({
      status: "loading",
      productIconThemes: this.snapshot.productIconThemes,
    });
    const run = (async () => {
      try {
        const productIconThemes = await this.loader(scan, roots, {
          signal: controller.signal,
        });
        if (generation !== this.generation) return;
        this.publish({ status: "ready", productIconThemes });
      } catch {
        if (generation !== this.generation) return;
        this.publish({ status: "ready", productIconThemes: [] });
      } finally {
        if (generation === this.generation) this.inflight = null;
      }
    })();
    this.inflight = run;
    return run;
  }

  __installForTests(
    productIconThemes: readonly ProductIconThemeRecord[] | null,
  ): void {
    this.generation += 1;
    this.controller?.abort();
    this.controller = null;
    this.inflight = null;
    this.scan = null;
    this.rootsKey = "";
    this.publish(
      productIconThemes === null
        ? IDLE
        : { status: "ready", productIconThemes: [...productIconThemes] },
    );
  }

  private publish(next: ProductIconThemeSnapshot): void {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}

/** The app-wide extension product icon-theme model. */
export const productIconThemeModel = new ProductIconThemeModel();

/** Test seam: synchronously install product icon themes (or clear). */
export function __installProductIconThemesForTests(
  productIconThemes: readonly ProductIconThemeRecord[] | null,
): void {
  productIconThemeModel.__installForTests(productIconThemes);
}

/** Test seam: return the singleton to its pre-scan idle state. */
export function __resetProductIconThemesForTests(): void {
  productIconThemeModel.__installForTests(null);
}
