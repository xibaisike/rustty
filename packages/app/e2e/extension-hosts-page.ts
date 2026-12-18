/**
 * The app's extension hosts against a running ttyx server (change
 * add-app-extension-host, task 4.2). Driven headlessly by
 * `packages/extension-host/scripts/verify-app-hosts.mjs`, which installs one
 * extension per kind and asserts both hosts acknowledged their initialization
 * data: the browser kind by the output channel its activation creates, the node
 * kind by the file its activation writes into the workspace.
 */

import {
  appExtensionHosts,
  startAppExtensionHosts,
} from "../src/extensionHost/appHosts";

export interface AppHostsVerification {
  readonly running: readonly string[];
  readonly failures: readonly { kind: string; reason: string }[];
  readonly unavailable: string | null;
  readonly worker: readonly string[];
  readonly node: readonly string[];
  readonly unhosted: readonly { id: string; reason: string }[];
  readonly channels: readonly string[];
}

declare global {
  interface Window {
    verifyAppHosts(options: {
      readonly timeoutMs: number;
      readonly channel: string;
    }): Promise<AppHostsVerification>;
  }
}

const idOf = (description: unknown): string => {
  const identifier = (description as { identifier?: { value?: string } })
    ?.identifier;
  return identifier?.value ?? "";
};

window.verifyAppHosts = async ({ timeoutMs, channel }) => {
  const hosts = appExtensionHosts();
  const stop = await startAppExtensionHosts({ pollMs: 250 });
  const deadline = Date.now() + timeoutMs;
  const settled = (): boolean => {
    const state = hosts.state();
    if (state.unavailable !== null || state.failures.length > 0) return true;
    return (
      state.running.includes("worker") &&
      state.running.includes("node") &&
      hosts.output.getSnapshot().channels.some((entry) => entry.name === channel)
    );
  };
  try {
    while (!settled() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const state = hosts.state();
    return {
      running: [...state.running],
      failures: state.failures.map((failure) => ({
        kind: failure.kind,
        reason: failure.reason,
      })),
      unavailable: state.unavailable,
      worker: (state.partition?.worker ?? []).map(idOf),
      node: (state.partition?.node ?? []).map(idOf),
      unhosted: (state.partition?.unhosted ?? []).map((entry) => ({
        id: idOf(entry.description),
        reason: entry.reason,
      })),
      channels: hosts.output.getSnapshot().channels.map((entry) => entry.name),
    };
  } finally {
    stop();
    hosts.end("the verification ended");
  }
};