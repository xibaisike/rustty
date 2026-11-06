/**
 * AppHeader — top-right chrome for the notebook surface (UIUX.md §2.1 /
 * §5.9.1). Exactly two inline ghost icon buttons, `px-5 pt-2`, no card or bar
 * behind them: the theme toggle and the Settings entry point. Nothing else is
 * notebook-global.
 *
 * The theme toggle reads/writes the shared appearance store (views/theme.ts)
 * so it stays in sync with the Settings dialog's Appearance control; it
 * changes only the document theme class, never the notebook config (that is
 * committed by SettingsDialog on Save).
 */
import { Button, Icon } from "@ttyx/ui-kit";
import * as React from "react";

import { getThemeSnapshot, subscribeTheme, toggleTheme } from "./theme";

export interface AppHeaderProps {
  /** Called when the user clicks the settings (gear) button. */
  onOpenSettings: () => void;
  /** Forwarded to the gear button so the dialog can restore focus to it. */
  settingsButtonRef?: React.Ref<HTMLButtonElement>;
}

export function AppHeader({
  onOpenSettings,
  settingsButtonRef,
}: AppHeaderProps) {
  const theme = React.useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getThemeSnapshot,
  );
  const dark = theme === "dark";

  return (
    <div className="flex justify-end items-center gap-1 px-5 pt-2">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={toggleTheme}
        aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      >
        <Icon name={dark ? "sun" : "moon"} aria-hidden />
      </Button>
      <Button
        ref={settingsButtonRef}
        type="button"
        variant="ghost"
        size="icon"
        onClick={onOpenSettings}
        aria-label="Open settings"
      >
        <Icon name="settings" aria-hidden />
      </Button>
    </div>
  );
}
