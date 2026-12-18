/**
 * What the output service needs from ttyx: the channels an extension creates
 * and the changes it reports for them. The extension host writes a channel's
 * content to a file of its own and reports only that the content changed, so a
 * port reads that file to show what a channel holds.
 */

import type { UriComponents } from "../../uri.js";

/** The change an extension host reports for a channel. */
export type OutputUpdateKind = "append" | "replace" | "clear";

export interface OutputChannel {
  /** The identifier the host minted, which the extension host names the channel by. */
  readonly id: string;
  readonly name: string;
  /** Where the extension host writes the channel's content. */
  readonly file: UriComponents;
  readonly languageId: string | null;
  readonly extensionId: string | null;
}

export interface OutputPort {
  createChannel(channel: OutputChannel): void;
  /**
   * Reports that a channel's content changed. `till` is the byte offset the
   * extension host replaced or cleared up to; an append names none.
   */
  updateChannel(id: string, kind: OutputUpdateKind, till: number | null): void;
  revealChannel(id: string, preserveFocus: boolean): void;
  closeChannel(id: string): void;
  disposeChannel(id: string): void;
}
