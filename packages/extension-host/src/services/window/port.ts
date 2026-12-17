/**
 * What the window services need from ttyx: what the user answers when an
 * extension shows a message, a quick pick or an input box. The port never
 * sees the protocol's handles as anything to invent — it answers with the
 * item the user chose, and the host reports that item's own handle.
 */

/** A call the extension host gave up on before the user answered it. */
export interface WindowCancellation {
  readonly cancelled: boolean;
  onCancelled(listener: () => void): void;
}

export type MessageSeverity = "info" | "warning" | "error";

export interface MessageItem {
  /** The handle the extension host named the item by. */
  readonly handle: number;
  readonly title: string;
  /** The item that dismisses the message, as the extension marked it. */
  readonly isCloseAffordance: boolean;
}

export interface MessageRequest {
  readonly severity: MessageSeverity;
  readonly message: string;
  readonly detail: string | null;
  readonly modal: boolean;
  /** The extension the message comes from, as it names itself. */
  readonly source: string | null;
  readonly items: readonly MessageItem[];
}

export interface QuickPickItem {
  /** The handle the extension host named the item by; a separator has none. */
  readonly handle: number | null;
  readonly label: string;
  readonly description: string | null;
  readonly detail: string | null;
  readonly picked: boolean;
  readonly alwaysShow: boolean;
  readonly separator: boolean;
}

export interface QuickPickRequest {
  readonly title: string | null;
  readonly placeHolder: string | null;
  readonly prompt: string | null;
  readonly matchOnDescription: boolean;
  readonly matchOnDetail: boolean;
  readonly ignoreFocusLost: boolean;
  readonly canPickMany: boolean;
}

/**
 * One quick pick, from the call that shows it until the user answers. The
 * extension host sends the items after it has shown the pick, so the session
 * is what later calls deliver them to.
 */
export interface QuickPickSession {
  setItems(items: readonly QuickPickItem[]): void;
  /** Reports that the extension could not produce its items. */
  setError(message: string): void;
  /** The items the user picked, or nothing when the pick was dismissed. */
  readonly result: Promise<readonly QuickPickItem[] | undefined>;
}

export interface InputRequest {
  readonly title: string | null;
  readonly value: string;
  readonly valueSelection: readonly [number, number] | null;
  readonly prompt: string | null;
  readonly placeHolder: string | null;
  readonly password: boolean;
  readonly ignoreFocusLost: boolean;
}

export interface WindowPort {
  /** Answers with the item the user chose, or nothing when dismissed. */
  showMessage(
    request: MessageRequest,
    cancellation?: WindowCancellation,
  ): Promise<MessageItem | undefined>;
  showQuickPick(
    request: QuickPickRequest,
    cancellation?: WindowCancellation,
  ): QuickPickSession;
  /** Answers with what the user typed, or nothing when dismissed. */
  showInput(
    request: InputRequest,
    cancellation?: WindowCancellation,
  ): Promise<string | undefined>;
}
