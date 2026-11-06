import { useMemo } from "react";
import { getInfoSections } from "./InfoSectionRegistry";

/**
 * Right-rail inspector: titled, vertically stacked sections answering "where
 * am I, on which branch, with what uncommitted work" for the active session.
 * Sections come from the InfoSectionRegistry — Session first, then sections
 * contributed by other capabilities (e.g. Processes and Ports from
 * add-process-port-panel), each owning its own loading/empty/error frame.
 *
 * Styling is kit utilities and tokens only (change adopt-ui-kit-in-app,
 * task 7.1) — the old info.scss is retired; the class names below remain as
 * structural test hooks.
 */
export function InfoPanel() {
  // Registrations are boot-time static (same convention as the sidebar
  // registry), so a memoized read is safe.
  const sections = useMemo(() => getInfoSections(), []);
  return (
    <div className="info-panel flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-2 text-foreground">
      {sections.map(({ id, title, content: Content }) => (
        <section
          key={id}
          className="info-section flex min-w-0 flex-col gap-0.5"
          data-section={id}
        >
          <h3 className="info-section__title m-0 border-b px-1 pb-1 typography-micro font-semibold uppercase tracking-[0.04em] text-muted-foreground">
            {title}
          </h3>
          <div className="info-section__body flex min-w-0 flex-col pt-0.5">
            <Content />
          </div>
        </section>
      ))}
    </div>
  );
}
