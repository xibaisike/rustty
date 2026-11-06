import { registerInfoSection } from "./InfoSectionRegistry";
import { SnapshotsSection } from "./SnapshotsSection";

/**
 * Contribute the Snapshots section to the Info panel, below the built-in
 * Session section and above the process/port inspection sections. Safe to
 * call again — the registry's duplicate-id guard ignores repeats.
 */
export function registerSnapshotsSection() {
  registerInfoSection({
    id: "snapshots",
    title: "Snapshots",
    content: SnapshotsSection,
    order: 10,
  });
}
