import { useEffect } from "react";
import { OUTPUT_PANEL_ID } from "../../dock/adapters/OutputPanel";
import { activateSidebarPanel } from "../../dock/sidebarActions";
import { extOutputModel } from "../../models/ExtOutputModel";

/**
 * Controller — an extension's `show()` opens the output panel even while the
 * panel is not mounted: a reveal lives in the session, and only a mounted
 * panel would act on it, so a `rust-analyzer.openLogs` from a closed panel
 * would do nothing. Only a reveal that arrives after this mounts counts — the
 * one the session already holds is stale — and the panel the request opens
 * selects the revealed channel itself once it mounts.
 */
export function useExtOutputReveal(): void {
  useEffect(() => {
    let seen = extOutputModel.getSnapshot().reveal?.sequence ?? 0;
    return extOutputModel.subscribe(() => {
      const reveal = extOutputModel.getSnapshot().reveal;
      if (reveal === null || reveal.sequence <= seen) return;
      seen = reveal.sequence;
      activateSidebarPanel("right", OUTPUT_PANEL_ID);
    });
  }, []);
}
