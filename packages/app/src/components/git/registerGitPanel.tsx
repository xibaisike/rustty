import { VscGitBranchCompact } from "react-icons/vsc";
import { registerSidebarPanel } from "../../dock/surface/SidebarRegistry";
import { GitPanel } from "./GitPanel";

export function registerGitPanel(): void {
  registerSidebarPanel({
    id: "git",
    icon: <VscGitBranchCompact />,
    label: "Git",
    description: "Review and manage uncommitted changes.",
    content: GitPanel,
  });
}
