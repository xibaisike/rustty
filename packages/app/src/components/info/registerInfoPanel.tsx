import { VscServer } from "react-icons/vsc";
import { registerSidebarPanel } from "../../dock/surface/SidebarRegistry";
import { InfoIcon } from "../icons";
import { InfoPanel } from "./InfoPanel";
import { registerInfoSection } from "./InfoSectionRegistry";
import { SessionInfoSection } from "./SessionInfoSection";

/**
 * Register the Info surface first among the shell's surfaces (so it is the
 * right zone's default surface) along with its built-in Session section.
 * Info defaults to the right zone.
 */
export function registerInfoPanel(): void {
  registerInfoSection({
    id: "session",
    title: "Session",
    content: SessionInfoSection,
    order: 0,
  });
  registerSidebarPanel({
    id: "info",
    icon: <VscServer />,
    label: "Info",
    description: "Session state, cwd, branch and change counts.",
    content: InfoPanel,
  });
}
