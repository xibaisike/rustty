import {
  NAME_BY_NID,
  NID,
  type RpcCancellation,
  type RpcDispatch,
} from "@ttyx/vscode-protocol";
import { MAIN_THREAD_METHODS } from "./main-thread-methods.js";

export type MethodKind = "value" | "void";
export type ServiceOwner = "browser" | "server";

export type ServiceHandler = (
  method: string,
  args: unknown,
  cancellation?: RpcCancellation,
) => unknown;

export interface ServiceEntry {
  readonly name: string;
  readonly nid: number;
  readonly owner: ServiceOwner;
  readonly methods: Readonly<Record<string, MethodKind>>;
}

export type CallResolution =
  | {
      status: "implemented";
      service: string;
      method: string;
      handler: ServiceHandler;
    }
  | { status: "unsupported"; service: string; method: string; kind: MethodKind }
  | { status: "drift"; service: string | null; nid: number; method: string };

/** A call no handler answers: known but unimplemented, or never declared. */
export type UnresolvedCall = Extract<
  CallResolution,
  { status: "unsupported" | "drift" }
>;

interface Registration {
  readonly entry: ServiceEntry;
  readonly handlers: Map<string, ServiceHandler>;
}

const nidOf = (service: string): number => {
  const nid = (NID as Readonly<Record<string, number>>)[service];
  if (nid === undefined) {
    throw new Error(`${service} is not an identifier of the pinned runtime`);
  }
  return nid;
};

export class ServiceRegistry {
  #services = new Map<string, Registration>();

  constructor(
    declared: Readonly<
      Record<string, Readonly<Record<string, MethodKind>>>
    > = MAIN_THREAD_METHODS,
  ) {
    for (const [name, methods] of Object.entries(declared)) {
      this.#services.set(name, {
        entry: { name, nid: nidOf(name), owner: "browser", methods },
        handlers: new Map(),
      });
    }
  }

  implement(service: string, handlers: Record<string, ServiceHandler>): void {
    let registration = this.#services.get(service);
    if (!registration) {
      registration = {
        entry: {
          name: service,
          nid: nidOf(service),
          owner: "browser",
          methods: {},
        },
        handlers: new Map(),
      };
      this.#services.set(service, registration);
    }
    for (const [method, handler] of Object.entries(handlers)) {
      registration.handlers.set(method, handler);
    }
  }

  entry(service: string): ServiceEntry | undefined {
    return this.#services.get(service)?.entry;
  }

  entries(): readonly ServiceEntry[] {
    return [...this.#services.values()].map(
      (registration) => registration.entry,
    );
  }

  resolve(nid: number, method: string): CallResolution {
    const name = NAME_BY_NID[nid] ?? null;
    const registration = name ? this.#services.get(name) : undefined;
    if (name && registration) {
      const handler = registration.handlers.get(method);
      if (handler)
        return { status: "implemented", service: name, method, handler };
      const methods = registration.entry.methods;
      if (Object.hasOwn(methods, method)) {
        return {
          status: "unsupported",
          service: name,
          method,
          kind: methods[method],
        };
      }
    }
    return { status: "drift", service: name, nid, method };
  }
}

export function createServiceDispatch(
  registry: ServiceRegistry,
  onUnresolved: (
    call: UnresolvedCall,
    args: unknown,
    cancellation?: RpcCancellation,
  ) => unknown,
): RpcDispatch {
  return (nid, method, args, cancellation) => {
    const resolution = registry.resolve(nid, method);
    if (resolution.status === "implemented") {
      return resolution.handler(method, args, cancellation);
    }
    return onUnresolved(resolution, args, cancellation);
  };
}
