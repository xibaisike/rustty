// Shared header chrome for the two dock zone presentations: the title block
// (with its in-place rename editor) and the window-action cluster. Extracted
// from the floating card so a docked zone offers the same controls and the
// two headers cannot drift.
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useUiKitStrings } from "../../i18n";
import { Icon } from "../../icon/Icon";
import { VscVersions, VscWindow } from "react-icons/vsc";

/** The rename session a header title edits, shared by both presentations. */
export interface DockZoneRename {
  /** The caller supplied both a name and a commit callback. */
  canRename: boolean;
  isRenaming: boolean;
  draftName: string;
  inputRef: RefObject<HTMLInputElement | null>;
  startRename: () => void;
  cancelRename: () => void;
  commitRename: () => void;
  onDraftChange: (value: string) => void;
}

/**
 * The in-place rename state machine: a title double-click or the pencil starts
 * the session, Enter or blur commits a trimmed changed value, Escape cancels.
 * One session settles once — Enter commits and the input unmounts, which may
 * still dispatch a blur to the same handler.
 */
export function useZoneRename({
  name,
  onRenameCommit,
}: {
  name?: string;
  onRenameCommit?: (name: string) => void;
}): DockZoneRename {
  const canRename = name !== undefined && onRenameCommit !== undefined;
  const [isRenaming, setIsRenaming] = useState(false);
  const [draftName, setDraftName] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const renameSettledRef = useRef(true);

  useEffect(() => {
    if (!isRenaming) return;
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isRenaming]);

  const startRename = useCallback(() => {
    if (!canRename || isRenaming) return;
    renameSettledRef.current = false;
    setDraftName(name ?? "");
    setIsRenaming(true);
  }, [canRename, isRenaming, name]);

  const cancelRename = useCallback(() => {
    renameSettledRef.current = true;
    setIsRenaming(false);
    setDraftName("");
  }, []);

  const commitRename = useCallback(() => {
    if (renameSettledRef.current) return;
    renameSettledRef.current = true;
    const next = draftName.trim();
    setIsRenaming(false);
    setDraftName("");
    if (!next || next === name) return;
    onRenameCommit?.(next);
  }, [draftName, name, onRenameCommit]);

  return {
    canRename,
    isRenaming,
    draftName,
    inputRef,
    startRename,
    cancelRename,
    commitRename,
    onDraftChange: setDraftName,
  };
}

/** The header's leading title block: the caller's title (or the plain name),
 * swapped for the rename editor while a session is open. */
export function ZoneHeaderTitle({
  title,
  name,
  rename,
}: {
  title?: ReactNode;
  name?: string;
  rename: DockZoneRename;
}): ReactElement {
  const strings = useUiKitStrings();
  return (
    <div
      className="ttyd-zone__title"
      title={rename.canRename ? strings.dock.renamePanel : undefined}
      onDoubleClick={rename.canRename ? rename.startRename : undefined}
    >
      {rename.isRenaming ? (
        <input
          ref={rename.inputRef}
          className="ttyd-zone__rename-input"
          value={rename.draftName}
          aria-label={strings.dock.renamePanel}
          data-zone-no-drag=""
          onChange={(event) => rename.onDraftChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              rename.commitRename();
            }
          }}
          onBlur={rename.commitRename}
          onPointerDown={(event) => event.stopPropagation()}
        />
      ) : (
        <span className="ttyd-zone__title-label">{title ?? name}</span>
      )}
    </div>
  );
}

export interface ZoneHeaderActionsProps {
  isExpanded: boolean;
  /** The rename control is the floating card's: a docked zone has no header
   * title to edit. Both it and `onStartRename` must be given to offer it. */
  canRename?: boolean;
  onStartRename?: () => void;
  /** Docked only: pop the zone out into a floating card. */
  onFloat?: () => void;
  /** Floating only: embed the card into the center zone. */
  onEmbedToCenter?: () => void;
  /** Present only when the caller opted into minimizing this zone. */
  onMinimize?: () => void;
  onToggleExpanded: () => void;
  onClose: () => void;
  /** The expand toggle's label in each state. Docked zones expand over the
   * work area; floating cards maximize to the viewport. */
  expandLabels: { expand: string; expanded: string };
  /** The floating card's header drags: its controls must not start a move. */
  noDrag?: boolean;
}

/** The header's trailing window controls, in one order for both variants:
 * rename (floating only), float (docked only) or embed in center (floating
 * only), minimize, expand/maximize, close. */
export function ZoneHeaderActions({
  isExpanded,
  canRename = false,
  onStartRename,
  onFloat,
  onEmbedToCenter,
  onMinimize,
  onToggleExpanded,
  onClose,
  expandLabels,
  noDrag = false,
}: ZoneHeaderActionsProps): ReactElement {
  const strings = useUiKitStrings();
  return (
    <div
      className="ttyd-zone__actions"
      {...(noDrag ? { "data-zone-no-drag": "" } : {})}
    >
      {canRename && onStartRename ? (
        <button
          type="button"
          className="ttyd-zone__action"
          onClick={onStartRename}
          title={strings.dock.renamePanel}
          aria-label={strings.dock.renamePanel}
        >
          <Icon name="pencil" />
        </button>
      ) : null}
      {onFloat ? (
        <button
          type="button"
          className="ttyd-zone__action"
          onClick={onFloat}
          title={strings.dock.floatPanel}
          aria-label={strings.dock.floatPanel}
        >
          <VscVersions />
        </button>
      ) : null}
      {onEmbedToCenter ? (
        <button
          type="button"
          className="ttyd-zone__action"
          onClick={onEmbedToCenter}
          title={strings.dock.embedPanel}
          aria-label={strings.dock.embedPanel}
        >
          <VscWindow />

        </button>
      ) : null}
      {onMinimize ? (
        <button
          type="button"
          className="ttyd-zone__action"
          onClick={onMinimize}
          title={strings.dock.minimizePanel}
          aria-label={strings.dock.minimizePanel}
        >
          <Icon name="subtract" />
        </button>
      ) : null}
      <button
        type="button"
        className="ttyd-zone__action"
        onClick={onToggleExpanded}
        title={isExpanded ? expandLabels.expanded : expandLabels.expand}
        aria-label={isExpanded ? expandLabels.expanded : expandLabels.expand}
        aria-pressed={isExpanded}
      >
        <Icon name={isExpanded ? "fullscreen-exit" : "fullscreen"} />
      </button>
      <button
        type="button"
        className="ttyd-zone__action"
        onClick={onClose}
        title={strings.dock.closePanel}
        aria-label={strings.dock.closePanel}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}
