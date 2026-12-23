import { VscOutput } from "react-icons/vsc";
import { OUTPUT_PANEL_ID, OutputPanel } from "../../dock/adapters/OutputPanel";
import { registerSidebarPanel } from "../../dock/surface/SidebarRegistry";

/** The surface the followed session's extensions fill: the output channels
 * they write to. It lives in the bottom zone, like VS Code's panel, and stays
 * off the right rail: the output panel opens through its chord (Mod+Shift+U)
 * or an extension's `show()`. The views they contribute are registered per
 * view, as they come and go (`useExtTreeViewPanels`). */
export function registerExtPanels(): void {
  registerSidebarPanel({
    id: OUTPUT_PANEL_ID,
    icon: <VscOutput />,
    label: "Output",
    description: "What an extension writes to its output channels.",
    content: OutputPanel,
    defaultZone: "bottom",
    hiddenFromRail: true,
  });
}
