/**
 * Settings-open intent (add-workspace-content-search, command palette): a
 * notification seam letting any feature (the palette's Settings command, the
 * offline server pane) ask the shell's settings dialog to open, optionally on
 * one section. The dialog's open state stays local to its owner (the control
 * cluster); this module only carries the request. No React import — consumers
 * subscribe from an effect.
 */

import type { SettingsSectionId } from "../components/settings/SettingsDialog";

type SettingsOpenListener = (section?: SettingsSectionId) => void;

const listeners = new Set<SettingsOpenListener>();

/** Ask the settings dialog to open. Dropped when nothing listens. */
export function requestSettingsOpen(section?: SettingsSectionId): void {
  for (const listener of [...listeners]) listener(section);
}

/** Listen for open requests; returns the unsubscribe function. */
export function subscribeSettingsOpen(
  listener: SettingsOpenListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
