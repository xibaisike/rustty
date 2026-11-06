import { registerInfoSection } from "./InfoSectionRegistry";
import { PortsSection } from "./PortsSection";
import { ProcessesSection } from "./ProcessesSection";

/**
 * Contribute the read-only process and port sections to the Info panel.
 * Registering separately keeps the registry declarative and the panel
 * extensible for other contributors. Safe to call again — the registry's
 * duplicate-id guard ignores repeats (same convention as the built-in
 * panel registration).
 */
export function registerProcessPortSections() {
  registerInfoSection({
    id: "processes",
    title: "Processes",
    content: ProcessesSection,
  });
  registerInfoSection({
    id: "ports",
    title: "Ports",
    content: PortsSection,
  });
}
