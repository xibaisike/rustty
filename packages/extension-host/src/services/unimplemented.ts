import type { MethodKind, UnresolvedCall } from "./registry.js";

export interface UnimplementedCall {
  readonly service: string;
  readonly method: string;
  /** Null when the method is absent from the host's own service table. */
  readonly kind: MethodKind | null;
  readonly count: number;
}

/** The name a call is recorded and reported under. */
export const serviceLabel = (call: UnresolvedCall): string =>
  call.status === "drift" ? (call.service ?? `nid ${call.nid}`) : call.service;

interface Entry {
  service: string;
  method: string;
  kind: MethodKind | null;
  count: number;
}

/**
 * Every call the host does not implement, kept apart by whether the host's own
 * service table declares the method: a known method it does not implement, or a
 * method it has never seen, which is what a runtime upgrade looks like.
 */
export class UnimplementedCalls {
  #unsupported = new Map<string, Entry>();
  #drift = new Map<string, Entry>();

  record(call: UnresolvedCall): void {
    const drift = call.status === "drift";
    const records = drift ? this.#drift : this.#unsupported;
    const service = serviceLabel(call);
    const key = `${service}.${call.method}`;
    const entry = records.get(key);
    if (entry) entry.count += 1;
    else {
      records.set(key, {
        service,
        method: call.method,
        kind: drift ? null : call.kind,
        count: 1,
      });
    }
  }

  unsupported(): readonly UnimplementedCall[] {
    return [...this.#unsupported.values()].map((entry) => ({ ...entry }));
  }

  drift(): readonly UnimplementedCall[] {
    return [...this.#drift.values()].map((entry) => ({ ...entry }));
  }
}
