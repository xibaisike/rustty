/** A URI as it crosses the wire: the components the runtime's `URI.revive` restores. */
export interface UriComponents {
  readonly $mid?: 1;
  readonly scheme: string;
  readonly authority?: string;
  readonly path?: string;
  readonly query?: string;
  readonly fragment?: string;
}

/** What two URIs must agree on to name the same resource. */
export const uriKey = (uri: UriComponents): string =>
  JSON.stringify([
    uri.scheme,
    uri.authority ?? "",
    uri.path ?? "",
    uri.query ?? "",
    uri.fragment ?? "",
  ]);
