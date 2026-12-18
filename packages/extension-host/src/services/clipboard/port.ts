/**
 * What the clipboard service needs from ttyx: the user's own clipboard, as
 * text — the one ttyx's terminal copies to.
 */
export interface ClipboardPort {
  readText(): Promise<string>;
  writeText(text: string): Promise<void>;
}
