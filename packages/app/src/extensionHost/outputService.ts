/**
 * The extension host's output port over ttyx's output channels (change
 * add-browser-extension-host, task 6.6). The extension host keeps a channel's
 * content in the file it names when it creates the channel, so what ttyx holds
 * is the channel itself and a revision a reader watches to know the content
 * changed.
 */

import type { OutputChannel, OutputPort } from "@ttyx/extension-host";

export interface ExtensionOutputChannel extends OutputChannel {
  /** Bumped on every change the extension host reports, so a reader re-reads. */
  readonly revision: number;
  /** Whether the extension asked for the channel to be shown. */
  readonly visible: boolean;
}

export interface ExtensionOutputSnapshot {
  readonly channels: readonly ExtensionOutputChannel[];
}

export interface ExtensionOutputService {
  readonly port: OutputPort;
  subscribe(listener: () => void): () => void;
  getSnapshot(): ExtensionOutputSnapshot;
}

export function createExtensionOutputService(): ExtensionOutputService {
  const listeners = new Set<() => void>();
  const channels = new Map<string, ExtensionOutputChannel>();
  let snapshot: ExtensionOutputSnapshot = { channels: [] };

  const publish = (): void => {
    snapshot = { channels: [...channels.values()] };
    for (const listener of [...listeners]) listener();
  };

  const update = (
    id: string,
    change: (channel: ExtensionOutputChannel) => ExtensionOutputChannel,
  ): void => {
    const channel = channels.get(id);
    if (!channel) return;
    channels.set(id, change(channel));
    publish();
  };

  return {
    port: {
      createChannel(channel) {
        channels.set(channel.id, { ...channel, revision: 0, visible: false });
        publish();
      },
      updateChannel(id) {
        update(id, (channel) => ({
          ...channel,
          revision: channel.revision + 1,
        }));
      },
      revealChannel(id) {
        update(id, (channel) => ({ ...channel, visible: true }));
      },
      closeChannel(id) {
        update(id, (channel) => ({ ...channel, visible: false }));
      },
      disposeChannel(id) {
        if (!channels.delete(id)) return;
        publish();
      },
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
  };
}
