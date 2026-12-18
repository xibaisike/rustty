import {
  type HostKind,
  type HostKindResolution,
  resolveHostKind,
} from "@ttyx/extension-host";

import type { ExtensionScan } from "./scan.js";

/** An installed extension no kind can host, with the reason it resolves to none. */
export interface UnhostedExtension {
  readonly description: unknown;
  readonly reason: string;
}

/** The scan's descriptions, split by the kind that hosts them. */
export interface ExtensionHostPartition {
  readonly worker: readonly unknown[];
  readonly node: readonly unknown[];
  readonly unhosted: readonly UnhostedExtension[];
}

/** The kinds, in the order they are started. */
export const HOST_KINDS: readonly HostKind[] = ["worker", "node"];

/**
 * Splits a scan by the kind each description resolves to, with no override:
 * the sides an extension declares decide, and an extension that ships no entry
 * point for a kind it declares is left out of every host.
 */
export function partitionExtensions(
  scan: ExtensionScan,
): ExtensionHostPartition {
  const worker: unknown[] = [];
  const node: unknown[] = [];
  const unhosted: UnhostedExtension[] = [];
  for (const description of scan.extensions) {
    const resolved: HostKindResolution = resolveHostKind(description);
    if (!resolved.hosted) {
      unhosted.push({ description, reason: resolved.reason });
      continue;
    }
    (resolved.kind === "worker" ? worker : node).push(description);
  }
  return { worker, node, unhosted };
}

/** The kinds the selection hosts at least one extension in. */
export function hostedKinds(
  hosted: Partial<Record<HostKind, readonly unknown[]>>,
): readonly HostKind[] {
  return HOST_KINDS.filter((kind) => (hosted[kind]?.length ?? 0) > 0);
}
