import { VscListTree, VscOutput } from "react-icons/vsc";
import { OUTPUT_PANEL_ID, OutputPanel } from "../../dock/adapters/OutputPanel";
import {
  TREE_VIEW_PANEL_ID,
  TreeViewPanel,
} from "../../dock/adapters/TreeViewPanel";
import { registerSidebarPanel } from "../../dock/surface/SidebarRegistry";

/** The surfaces the followed session's extensions fill: the output channels
 * they write to, and the views they contribute. Both live in the bottom
 * zone, like VS Code's panel, and stay off the right rail: the output panel
 * opens through its chord (Mod+Shift+U) or an extension's `show()`. */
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
  registerSidebarPanel({
    id: TREE_VIEW_PANEL_ID,
    icon: <VscListTree />,
    label: "Extension views",
    description: "Views an extension contributes to the workspace.",
    content: TreeViewPanel,
    defaultZone: "bottom",
    hiddenFromRail: true,
  });
}
