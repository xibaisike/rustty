import type { UnresolvedCall } from "./registry.js";
import { serviceLabel, type UnimplementedCalls } from "./unimplemented.js";

/** The rejection an extension observes for a call the host does not implement. */
export class UnsupportedCallError extends Error {
  readonly service: string;
  readonly method: string;

  constructor(service: string, method: string) {
    super(`${service}.${method} is not implemented by the ttyx extension host`);
    this.name = "UnsupportedCallError";
    this.service = service;
    this.method = method;
  }
}

/**
 * Answers a call no handler implements: a method the host declares as void
 * gets the protocol's empty reply, and everything else is rejected by name. A
 * method absent from the host's own service table is rejected too — the host
 * cannot know it returns nothing, and an empty success would hide the drift.
 */
export function createUnsupportedPolicy(
  calls: UnimplementedCalls,
): (call: UnresolvedCall) => unknown {
  return (call) => {
    calls.record(call);
    if (call.status === "unsupported" && call.kind === "void") return undefined;
    throw new UnsupportedCallError(serviceLabel(call), call.method);
  };
}
