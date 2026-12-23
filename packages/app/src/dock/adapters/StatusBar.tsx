// The dock's status bar: the kit owns the strip, its items' chrome and the
// anchored menu; this adapter resolves the LSP item from the status model and
// renders the menu's content (change add-dock-status-bar, design D6/D9). The
// bar is general chrome — the LSP item is its first tenant, so an empty item
// list leaves the shell exactly as it renders without a bar.

import {
  DockStatusBar,
  type DockStatusBarItem,
  type DockStatusBarTone,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  Icon,
} from "@ttyx/ui-kit";
import type { ReactElement } from "react";
import { useExtStatusBar } from "../../controller/ExtStatusBarController";
import { useLspStatus } from "../../controller/LspStatusController";
import type { ExtStatusBarEntry } from "../../models/ExtStatusBarModel";
import type {
  LspStatusSnapshot,
  LspStatusState,
} from "../../models/LspStatusModel";
import { requestOutputChannel } from "../outputChannelActions";
import { activateSidebarPanel } from "../sidebarActions";
import {
  ExtStatusBarTooltip,
  labelText,
  leadingIcons,
  statusColors,
} from "./extStatusBarContent";
import { OUTPUT_PANEL_ID } from "./OutputPanel";

const LSP_ITEM_KEY = "lsp";
const EXT_ITEM_PREFIX = "ext:";
/** The reserved catalog entry served by the VS Code facade. */
const FACADE_PRESET_ID = "vscode";
/** The output channel the facade writes its session log to. */
const FACADE_CHANNEL = "facade";

const TONE: Record<LspStatusState, DockStatusBarTone> = {
  none: "neutral",
  "not-installed": "warning",
  disabled: "neutral",
  connecting: "neutral",
  ready: "success",
  dead: "danger",
  stopped: "warning",
};

const STATE_WORD: Record<LspStatusState, string> = {
  none: "",
  "not-installed": "not installed",
  disabled: "disabled",
  connecting: "connecting",
  ready: "ready",
  dead: "exited",
  stopped: "stopped",
};

/** What the item says beside the server's name; a failed start says so. */
function stateWord(status: LspStatusSnapshot): string {
  if (status.failure !== null && status.state === "dead") {
    return "failed to start";
  }
  return STATE_WORD[status.state];
}

type LspStatusApi = LspStatusSnapshot & {
  restart: () => void;
  stop: () => void;
  start: () => void;
  enable: () => void;
};

/** The item's menu: the actions valid for its state, then the session's log. */
function LspStatusMenu({ status }: { status: LspStatusApi }): ReactElement {
  const { state, root, presetId, serverName, install, failure, log } = status;
  // A session with no reported root yet has no identity to act on.
  const identified = root !== null;
  const live = state === "ready" || state === "connecting";
  return (
    <>
      {state === "disabled" ? (
        <DropdownMenuItem onSelect={() => status.enable()}>
          Enable {serverName}
        </DropdownMenuItem>
      ) : null}
      {state === "not-installed" ? (
        <>
          <DropdownMenuLabel>{serverName} is not installed</DropdownMenuLabel>
          {install !== null ? (
            <>
              <div className="px-2 py-1 typography-ui-label text-muted-foreground">
                Install with{" "}
                <code className="font-mono" data-testid="lsp-install-command">
                  {install.command}
                </code>
              </div>
              <DropdownMenuItem asChild>
                <a
                  href={install.docsUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  Documentation
                  <Icon name="external-link" className="size-3.5" />
                </a>
              </DropdownMenuItem>
            </>
          ) : null}
        </>
      ) : null}
      {state === "stopped" ? (
        <DropdownMenuItem onSelect={() => status.start()}>
          Start server
        </DropdownMenuItem>
      ) : null}
      {identified && state !== "stopped" ? (
        <DropdownMenuItem onSelect={() => status.restart()}>
          Restart server
        </DropdownMenuItem>
      ) : null}
      {identified && live ? (
        <DropdownMenuItem onSelect={() => status.stop()}>
          Stop server
        </DropdownMenuItem>
      ) : null}
      {failure !== null ? (
        <DropdownMenuLabel className="text-destructive" role="note">
          {failure}
        </DropdownMenuLabel>
      ) : null}
      <DropdownMenuSeparator />
      {presetId === FACADE_PRESET_ID ? (
        // The facade logs to an output channel, not to this session's buffer.
        <DropdownMenuItem
          onSelect={() => {
            activateSidebarPanel("right", OUTPUT_PANEL_ID);
            requestOutputChannel(FACADE_CHANNEL);
          }}
        >
          Session log
        </DropdownMenuItem>
      ) : (
        <>
          <DropdownMenuLabel>Session log</DropdownMenuLabel>
          {log.length === 0 ? (
            <div
              className="px-2 py-1 typography-ui-label text-muted-foreground"
              data-testid="lsp-log-empty"
            >
              This session logged nothing.
            </div>
          ) : (
            <div
              className="max-h-64 overflow-y-auto px-2 py-1 font-mono typography-micro"
              data-testid="lsp-log"
            >
              {log.map((entry, index) => (
                <div
                  key={`${entry.at}-${index}`}
                  data-log-source={entry.source}
                  className="whitespace-pre-wrap break-words"
                >
                  {entry.text}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}

function extTone(entry: ExtStatusBarEntry): DockStatusBarTone {
  if (entry.backgroundColor === "statusBarItem.errorBackground")
    return "danger";
  if (entry.backgroundColor === "statusBarItem.warningBackground")
    return "warning";
  return "neutral";
}

function extItem(
  entry: ExtStatusBarEntry,
  runCommand: (command: { id: string; arguments?: readonly unknown[] }) => void,
): DockStatusBarItem {
  const tooltip = entry.tooltip ? (
    <ExtStatusBarTooltip tooltip={entry.tooltip} onCommand={runCommand} />
  ) : null;
  return {
    key: `${EXT_ITEM_PREFIX}${entry.key}`,
    label: labelText(entry.text) || entry.name || "Extension",
    icon: leadingIcons(entry.text),
    tone: extTone(entry),
    ...statusColors(entry),
    title: entry.name,
    // The tooltip is hover content, never the click: the item's own command
    // stays what an activation runs, as VS Code does.
    hover: tooltip,
  };
}

/** The shell's status bar, or nothing while no item has anything to report. */
export function StatusBar(): ReactElement | null {
  const status = useLspStatus();
  const ext = useExtStatusBar();

  const lspItem: DockStatusBarItem | null =
    status.state === "none"
      ? null
      : {
          key: LSP_ITEM_KEY,
          label: status.serverName ?? "Language server",
          icon: <Icon name="braces" className="size-3.5" />,
          tone: TONE[status.state],
          state: stateWord(status),
          menu: <LspStatusMenu status={status} />,
        };

  const extLeft = ext.entries
    .filter((entry) => entry.alignment === "left")
    .map((entry) =>
      extItem(entry, (command) => ext.runCommand(entry.source, command)),
    );
  const extRight = ext.entries
    .filter((entry) => entry.alignment === "right")
    .map((entry) =>
      extItem(entry, (command) => ext.runCommand(entry.source, command)),
    );

  const leading = lspItem ? [lspItem, ...extLeft] : extLeft;
  if (leading.length === 0 && extRight.length === 0) return null;

  const onActivate = (key: string): void => {
    if (!key.startsWith(EXT_ITEM_PREFIX)) return;
    const entryKey = key.slice(EXT_ITEM_PREFIX.length);
    const entry = ext.entries.find((candidate) => candidate.key === entryKey);
    if (entry) ext.activate(entry);
  };

  return (
    <DockStatusBar
      leading={leading}
      trailing={extRight}
      onActivate={onActivate}
    />
  );
}
