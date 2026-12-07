import {
  DockRailActions,
  DockSidebarToggle,
  type DockSidebarPeek,
} from "@ttyx/ui-kit";
import { useEffect, useRef, useState } from "react";
import {
  type FloatZoneVisibilitySettings,
  type RailSurfacesSettings,
  SettingsDialog,
  type SettingsSectionId,
} from "../../../components/settings/SettingsDialog";
import { subscribeSettingsOpen } from "../../../settings/settingsIntents";
import { toggleMode, useTheme } from "../../../theme";
import { requestNewTerminal } from "../../sessionActions";

interface Props {
  /** Whether the session sidebar is open — the toggle reports it as pressed. */
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  peekTriggerHandlers: DockSidebarPeek["triggerHandlers"];
}

/**
 * Adapter — the persistent control cluster bound to the app (design D1): the
 * kit is the View (`@ttyx/ui-kit` `DockSidebarToggle` owns the corner
 * chrome, the tooltip timing, and the `--ttyd-cluster-*` publication); this
 * adapter passes the controller's sidebar state and the sidebar-peek trigger
 * handlers through.
 */
export function ControlCluster({
  sidebarOpen,
  onToggleSidebar,
  peekTriggerHandlers,
}: Props) {
  return (
    <DockSidebarToggle
      sidebarOpen={sidebarOpen}
      onToggleSidebar={onToggleSidebar}
      peekTriggerHandlers={peekTriggerHandlers}
    />
  );
}

export interface RailHoverPreviewSetting {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
}

/**
 * Adapter — the rail foot's controls bound to the app: the kit renders the
 * new-terminal, settings, and theme-toggle chrome (`DockRailActions`);
 * this adapter feeds the app's theme store and session actions, owns the
 * settings dialog's open state (including open requests from the command
 * palette), and hands the dialog in as the kit's caller-rendered slot.
 */
export function ControlClusterActions({
  railSurfaces,
  railHoverPreview,
  floatZone,
}: {
  railSurfaces?: RailSurfacesSettings;
  railHoverPreview?: RailHoverPreviewSetting;
  floatZone?: FloatZoneVisibilitySettings;
} = {}) {
  const theme = useTheme();
  const [settingsOpen, setSettingsOpen] = useState(false);
  // A section asked for by an intent is consumed once the dialog closes, so a
  // later plain open keeps whatever section the user last viewed.
  const [requestedSection, setRequestedSection] = useState<
    SettingsSectionId | undefined
  >();
  const settingsButtonRef = useRef<HTMLButtonElement | null>(null);

  // Open requests from other surfaces (the command palette's Settings
  // command, the offline server pane): the dialog's state stays here; the
  // seam only carries the ask.
  useEffect(
    () =>
      subscribeSettingsOpen((section) => {
        setRequestedSection(section);
        setSettingsOpen(true);
      }),
    [],
  );

  return (
    <DockRailActions
      onNewTerminal={() => {
        void requestNewTerminal();
      }}
      onOpenSettings={() => setSettingsOpen(true)}
      settingsButtonRef={settingsButtonRef}
      theme={theme}
      onToggleTheme={toggleMode}
      settingsDialog={
        <SettingsDialog
          open={settingsOpen}
          onOpenChange={(open) => {
            setSettingsOpen(open);
            if (!open) setRequestedSection(undefined);
          }}
          initialSection={requestedSection}
          finalFocus={settingsButtonRef}
          railSurfaces={railSurfaces}
          railHoverPreview={railHoverPreview}
          floatZone={floatZone}
        />
      }
    />
  );
}
