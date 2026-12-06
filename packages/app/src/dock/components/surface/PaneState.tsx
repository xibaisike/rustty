import { Icon } from "@ttyx/ui-kit";
import type { ReactNode } from "react";
import "./PaneState.scss";

/** The pane layer's idle grammar, shared by the Suspense fallbacks and the
    surfaces' own loading states so chunk load and data load read as one. */
export function PaneState({
  icon = "loader",
  spin = false,
  children,
}: {
  icon?: "loader" | "file-2";
  spin?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="pane-state pane-enter"
      data-spin={spin || undefined}
    >
      <span className="pane-state__stage" aria-hidden="true">
        {spin && <span className="pane-state__glow" />}
        <svg className="pane-state__orbit" viewBox="0 0 64 64" fill="none">
          <circle className="pane-state__orbit-track" cx="32" cy="32" r="29" />
          {spin && (
            <circle className="pane-state__orbit-arc" cx="32" cy="32" r="29" />
          )}
        </svg>
        <span className="pane-state__chip">
          <Icon name={icon} width={20} height={20} />
        </span>
      </span>
      <span className="pane-state__label typography-micro">{children}</span>
      {spin && (
        <span className="pane-state__flow" aria-hidden="true">
          <span className="pane-state__flow-sweep" />
        </span>
      )}
    </div>
  );
}
