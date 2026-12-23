/**
 * What the status-bar service needs from ttyx: the entries an extension shows
 * in the status bar, and the ones it takes away again.
 */

export type StatusBarColor =
  | { readonly kind: "theme"; readonly id: string }
  | { readonly kind: "css"; readonly value: string };

export interface StatusBarTooltip {
  readonly markdown: string;
  /** Whether every `command:` link in the markdown is runnable. */
  readonly trusted: boolean;
  /** The command ids the extension allowed besides the markdown being trusted. */
  readonly trustedCommands: readonly string[] | null;
}

export interface StatusBarCommand {
  readonly id: string;
  readonly arguments: readonly unknown[];
}

export interface StatusBarEntry {
  /** The identifier the extension host names the entry by. */
  readonly entryId: string;
  /** The extension that published the entry, when the call names one. */
  readonly extensionId: string | null;
  readonly name: string;
  readonly text: string;
  /** The entry's tooltip markdown and the trust the extension declared. */
  readonly tooltip: StatusBarTooltip | null;
  /** The command a click runs, when the entry names one. */
  readonly command: StatusBarCommand | null;
  readonly color: StatusBarColor | null;
  readonly backgroundColor: StatusBarColor | null;
  readonly alignLeft: boolean;
  readonly priority: number | null;
  readonly accessibilityLabel: string | null;
}

export interface StatusBarPort {
  setEntry(entry: StatusBarEntry): void;
  disposeEntry(entryId: string): void;
}
