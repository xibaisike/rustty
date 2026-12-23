import { factsFromManifest } from "./facts.js";
import {
  GalleryError,
  isSegment
} from "./registry.js";
function splitIdentifier(id) {
  const dot = id.indexOf(".");
  const namespace = dot === -1 ? "" : id.slice(0, dot);
  const name = dot === -1 ? "" : id.slice(dot + 1);
  if (!isSegment(namespace) || !isSegment(name))
    throw new GalleryError(
      400,
      "gallery_bad_identifier",
      "an extension identifier must be a namespace and a name"
    );
  return { namespace, name };
}
function failed(id, error) {
  if (error instanceof GalleryError)
    return new GalleryError(error.status, error.code, `${id}: ${error.message}`);
  return new GalleryError(
    502,
    "gallery_failed",
    `${id}: ${String(error?.message ?? error).slice(0, 300)}`
  );
}
async function planInstall({
  registry,
  root,
  installed
}) {
  const nodes = /* @__PURE__ */ new Map();
  const wanted = /* @__PURE__ */ new Map([[root.id, root.version]]);
  const queue = [root.id];
  while (queue.length > 0) {
    const id = queue.shift();
    if (nodes.has(id)) continue;
    const { namespace, name } = splitIdentifier(id);
    let detail;
    try {
      detail = await registry.detail(namespace, name, wanted.get(id));
    } catch (error) {
      throw failed(id, error);
    }
    if (!detail.version)
      throw new GalleryError(
        502,
        "gallery_invalid",
        `${id}: the registry named no version for this extension`
      );
    const manifest = await registry.manifestOf(detail);
    if (!manifest)
      throw new GalleryError(
        502,
        "gallery_manifest_unavailable",
        `${id}: the registry did not answer this extension's manifest`
      );
    const dependencies = factsFromManifest(manifest, null).dependencies;
    nodes.set(id, { id, namespace, name, version: detail.version, detail, dependencies });
    for (const dependency of dependencies) {
      if (installed.has(dependency) || wanted.has(dependency)) continue;
      wanted.set(dependency, void 0);
      queue.push(dependency);
    }
  }
  const order = [];
  const seen = /* @__PURE__ */ new Set();
  const visiting = /* @__PURE__ */ new Set();
  const visit = (id) => {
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
export {
  planInstall,
  splitIdentifier
};
