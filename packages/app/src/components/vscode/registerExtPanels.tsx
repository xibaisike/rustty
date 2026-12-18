import { VscListTree, VscOutput } from "react-icons/vsc";
import { OUTPUT_PANEL_ID, OutputPanel } from "../../dock/adapters/OutputPanel";
import {
  TREE_VIEW_PANEL_ID,
  TreeViewPanel,
} from "../../dock/adapters/TreeViewPanel";
import { registerSidebarPanel } from "../../dock/surface/SidebarRegistry";

/** The surfaces the followed session's extensions fill: the output channels
 * they write to, and the views they contribute. Both default to the right
 * zone, beside the other inspection surfaces. */
export function registerExtPanels(): void {
  registerSidebarPanel({
    id: OUTPUT_PANEL_ID,
    icon: <VscOutput />,
    label: "Output",
    description: "What an extension writes to its output channels.",
    content: OutputPanel,
  });
  registerSidebarPanel({
    id: TREE_VIEW_PANEL_ID,
    icon: <VscListTree />,
    label: "Extension views",
    description: "Views an extension contributes to the workspace.",
    content: TreeViewPanel,
  });
}
