/** Shared by the gallery tests that drive the registry client with a fake fetch. */
/** A response the registry client can read, from a status, a body and headers. */
export function registryReply(status, body, headers = {}) {
  const bytes = body === undefined ? null : Buffer.from(body);
  return {
    status,
    headers: {
      get: (name) => {
        const key = name.toLowerCase();
        if (key in headers) return headers[key];
        return key === "content-type" ? "application/json" : null;
      },
    },
    body: (async function* () {
      if (bytes) yield new Uint8Array(bytes);
    })(),
  };
}
