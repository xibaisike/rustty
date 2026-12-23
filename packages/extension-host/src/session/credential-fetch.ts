/**
 * The fetch wrapper a worker prelude installs when the host hands it ttyx's
 * credential. A browser does not attach the page's session to a worker's own
 * requests, so the worker's requests to ttyx's origin carry the header
 * explicitly; a request to any other origin is passed through untouched, and
 * so is one that already names the header.
 */
export function credentialFetchSource(
  origin: string,
  authorization: string,
): string {
  return `((inner) => (input, init) => {
  const url = new URL(typeof input === "string" ? input : input.href ?? input.url, ${JSON.stringify(origin)});
  if (url.origin !== ${JSON.stringify(origin)}) return inner(input, init);
  const headers = new Headers(init?.headers ?? (typeof input === "string" ? undefined : input.headers));
  if (!headers.has("authorization")) headers.set("authorization", ${JSON.stringify(authorization)});
  return inner(input, { ...init, headers });
})(globalThis.fetch)`;
}
