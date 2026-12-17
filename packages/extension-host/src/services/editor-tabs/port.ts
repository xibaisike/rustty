/**
 * What the editor-tab service needs from ttyx: the tabs the user has open,
 * grouped the way ttyx groups them, and the power to close them.
 */

import type { UriComponents } from "../../uri.js";

/** What a tab shows. */
export type EditorTabInput =
  | { readonly kind: "document"; readonly uri: UriComponents }
  | { readonly kind: "terminal" };

export interface EditorTabState {
  /** The identifier the extension host names the tab by; unique across groups. */
  readonly id: string;
  readonly label: string;
  readonly input: EditorTabInput;
  readonly isDirty: boolean;
  readonly isPinned: boolean;
  readonly isPreview: boolean;
  /** Whether the tab is the one its group shows. */
  readonly isActive: boolean;
}

export interface EditorTabGroupState {
  /** ttyx's own name for the group. */
  readonly id: string;
  readonly isActive: boolean;
  /** The protocol's zero-based position of the group. */
  readonly viewColumn: number;
  readonly tabs: readonly EditorTabState[];
}

export interface EditorTabsPort {
  state(): readonly EditorTabGroupState[];
  onDidChange(listener: () => void): () => void;
  /** Closes the named tabs; false when one of them is not open. */
  closeTabs(tabIds: readonly string[]): boolean;
  /** Closes every tab of the named groups; false when one of them is unknown. */
  closeGroups(groupIds: readonly string[]): boolean;
}
