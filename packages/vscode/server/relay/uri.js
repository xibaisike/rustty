// The relay mirrors documents under its own remote authority, while the editor
// and the facade address them with the URIs they built themselves. Only the
// path is shared between the two, so that is what identifies a document.
export function authorityOf(host, port) {
  return host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}

export function remoteUri(authority, path) {
  return {
    $mid: 1,
    scheme: "vscode-remote",
    authority,
    path,
    query: "",
    fragment: "",
  };
}

// A path that starts with "//" would be read as an authority by the extension
// host's URI transformer, which throws and poisons the whole connection.
export function isDocumentPath(path) {
  return (
    typeof path === "string" && path.startsWith("/") && !path.startsWith("//")
  );
}

export function decodePath(value) {
  if (typeof value === "string") {
    try {
      return decodeURIComponent(new URL(value).pathname);
    } catch {
      return null;
    }
  }
  if (value && typeof value.path === "string") {
    try {
      return decodeURIComponent(value.path);
    } catch {
      return value.path;
    }
  }
  return null;
}

export function toRemoteUri(value, authority) {
  const path = decodePath(value);
  if (!isDocumentPath(path)) return null;
  return remoteUri(authority, path);
}

export function trimTrailingSlash(path) {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

export function samePath(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  return trimTrailingSlash(left) === trimTrailingSlash(right);
}
