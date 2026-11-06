// derived from: ttyx/packages/app/src/dock/components/shell/ControlCluster.tsx @ 15aff70
// and ttyx/packages/app/src/dock/components/shell/sidebar.scss @ 15aff70
// The rail-foot controls of the dock composition, split out of the corner
// cluster: new terminal, the settings dialog opener, and the theme toggle —
// chrome, tooltip timing, and glyph sizes in the kit; every intent and the
// dialog element itself in the caller.
// provenance: extract-dock-layout-into-ui-kit (openspec)
import type { ReactNode, Ref } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../components/tooltip";
import { Icon } from "../../icon/Icon";
import { useUiKitStrings } from "../../i18n";

// Same hover delay as the context rail's tooltips.
const RAIL_ACTION_TOOLTIP_DELAY_MS = 150;

export interface DockRailActionsProps {
  /** Start a new terminal session. Hides the button when omitted. */
  onNewTerminal?: () => void;
  /** Open the caller's settings dialog. Hides the button when omitted. */
  onOpenSettings?: () => void;
  /** Caller-rendered settings dialog (its open state stays with the caller). */
  settingsDialog?: ReactNode;
  /** Ref for the settings button — the dialog's `finalFocus` target. */
  settingsButtonRef?: Ref<HTMLButtonElement>;
  /** The active theme; the toggle advertises the switch to the other one. */
  theme?: "light" | "dark";
  /** Toggle the theme. Hides the button when omitted (with `theme`). */
  onToggleTheme?: () => void;
}

/**
 * The rail foot controls of the dock composition: new terminal, the settings
 * dialog opener, and the theme toggle — chrome, tooltip timing, and glyph
 * sizes in the kit; every intent and the dialog element itself in the caller.
 */
export function DockRailActions({
  onNewTerminal,
  onOpenSettings,
  settingsDialog,
  settingsButtonRef,
  theme,
  onToggleTheme,
}: DockRailActionsProps = {}) {
  const strings = useUiKitStrings();
  const themeLabel =
    theme === "dark"
      ? strings.dock.switchToLightTheme
      : strings.dock.switchToDarkTheme;
  return (
    <>
      {onNewTerminal ? (
        <Tooltip delayDuration={RAIL_ACTION_TOOLTIP_DELAY_MS}>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="ttyd-control-cluster__button"
              aria-label={strings.dock.newTerminal}
              onClick={onNewTerminal}
            >
              <Icon name="add" width={18} height={18} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="left" sideOffset={6}>
            {strings.dock.newTerminal}
          </TooltipContent>
        </Tooltip>
      ) : null}
      {onOpenSettings ? (
        <Tooltip delayDuration={RAIL_ACTION_TOOLTIP_DELAY_MS}>
          <TooltipTrigger asChild>
            <button
              ref={settingsButtonRef}
              type="button"
              className="ttyd-control-cluster__button"
              aria-label={strings.dock.settings}
              aria-haspopup="dialog"
              onClick={onOpenSettings}
            >
              <Icon name="settings" width={20} height={20} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="left" sideOffset={6}>
            {strings.dock.settings}
          </TooltipContent>
        </Tooltip>
      ) : null}
      {theme && onToggleTheme ? (
        <Tooltip delayDuration={RAIL_ACTION_TOOLTIP_DELAY_MS}>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="ttyd-control-cluster__button"
              title={themeLabel}
              aria-label={themeLabel}
              onClick={onToggleTheme}
            >
              <Icon
                name={theme === "dark" ? "sun" : "moon"}
                width={20}
                height={20}
              />
            </button>
          </TooltipTrigger>
          <TooltipContent side="left" sideOffset={6}>
            {themeLabel}
          </TooltipContent>
        </Tooltip>
      ) : null}
      {settingsDialog}
    </>
  );
}
