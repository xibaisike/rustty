/**
 * The order an install runs in: the extension the user asked for, preceded by
 * the dependencies its own manifest declares that the runtime does not already
 * have.
 */
import {
  GalleryError,
  isSegment,
  type Registry,
  type RegistryDetail,
} from "./registry.js";

export interface PlannedInstall {
  readonly id: string;
  readonly namespace: string;
  readonly name: string;
  readonly version: string;
  readonly detail: RegistryDetail;
  readonly dependencies: readonly string[];
}

export interface PlanOptions {
  readonly registry: Registry;
  readonly root: { readonly id: string; readonly version?: string };
  /** Identifiers the runtime already has; they are neither read nor planned. */
  readonly installed: ReadonlySet<string>;
}

/** An identifier is `namespace.name`, split at its first dot. */
export function splitIdentifier(id: string): {
  namespace: string;
  name: string;
} {
  const dot = id.indexOf(".");
  const namespace = dot === -1 ? "" : id.slice(0, dot);
  const name = dot === -1 ? "" : id.slice(dot + 1);
  if (!isSegment(namespace) || !isSegment(name))
    throw new GalleryError(
      400,
      "gallery_bad_identifier",
      "an extension identifier must be a namespace and a name",
    );
  return { namespace, name };
}

/** A planning failure names the extension it happened to. */
function failed(id: string, error: unknown): GalleryError {
  if (error instanceof GalleryError)
    return new GalleryError(error.status, error.code, `${id}: ${error.message}`);
  return new GalleryError(
    502,
    "gallery_failed",
    `${id}: ${String((error as Error | null)?.message ?? error).slice(0, 300)}`,
  );
}

/** The identifiers an extension's own manifest declares it depends on. */
function dependenciesOf(manifest: Record<string, unknown>): string[] {
  const declared = manifest.extensionDependencies;
  return Array.isArray(declared)
    ? declared.filter((entry): entry is string => typeof entry === "string")
    : [];
}

export async function planInstall({
  registry,
  root,
  installed,
}: PlanOptions): Promise<PlannedInstall[]> {
  const nodes = new Map<string, PlannedInstall>();
  const wanted = new Map<string, string | undefined>([[root.id, root.version]]);
  const queue = [root.id];
  while (queue.length > 0) {
    const id = queue.shift() as string;
    if (nodes.has(id)) continue;
    const { namespace, name } = splitIdentifier(id);
    let detail: RegistryDetail;
    try {
      detail = await registry.detail(namespace, name, wanted.get(id));
    } catch (error) {
      throw failed(id, error);
    }
    if (!detail.version)
      throw new GalleryError(
        502,
        "gallery_invalid",
        `${id}: the registry named no version for this extension`,
      );
    const manifest = await registry.manifestOf(detail);
    if (!manifest)
      throw new GalleryError(
        502,
        "gallery_manifest_unavailable",
        `${id}: the registry did not answer this extension's manifest`,
      );
    const dependencies = dependenciesOf(manifest);
    nodes.set(id, { id, namespace, name, version: detail.version, detail, dependencies });
    for (const dependency of dependencies) {
      if (installed.has(dependency) || wanted.has(dependency)) continue;
      wanted.set(dependency, undefined);
      queue.push(dependency);
    }
  }

  // Dependencies first, each identifier once; a cycle drops its back edge
  // rather than looping, which is what a manifest that declares one deserves.
  const order: PlannedInstall[] = [];
  const seen = new Set<string>();
  const visiting = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id) || visiting.has(id)) return;
    const node = nodes.get(id);
    if (!node) return;
    visiting.add(id);
    for (const dependency of node.dependencies) visit(dependency);
    visiting.delete(id);
    seen.add(id);
    order.push(node);
  };
  visit(root.id);
  return order;
}
