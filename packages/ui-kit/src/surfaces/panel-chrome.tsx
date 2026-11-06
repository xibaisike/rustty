// Surface exemplars (change add-ui-kit, task 5.2): a panel with fixed header
// chrome and a body that scrolls inside it, and the quiet control strip that
// sits above such a body.
import * as React from "react";

import { ScrollableOverlay } from "../components/ScrollableOverlay";
import { cn } from "../lib/utils";

export interface PanelChromeProps extends Omit<React.ComponentProps<"section">, "title"> {
  /** Header label. Chrome text is addressed by role, so this is a plain string. */
  title?: React.ReactNode;
  /** Header actions — hover-revealed or always visible, at the header's end. */
  actions?: React.ReactNode;
  /** Extra classes for the header row itself. */
  headerClassName?: string;
  /** Extra classes for the scrolling body. */
  bodyClassName?: string;
  /** Fade the body's scroll edges as it scrolls. */
  scrollShadow?: boolean;
  children?: React.ReactNode;
}

/**
 * The frame every side panel wears: a fixed header (label plus an actions
 * slot) over a region that scrolls inside the panel. The header never moves
 * with the content, and the page behind the panel is not the scroller.
 */
export function PanelChrome({
  title,
  actions,
  className,
  headerClassName,
  bodyClassName,
  scrollShadow = false,
  children,
  ...props
}: PanelChromeProps) {
  return (
    <section
      data-slot="panel-chrome"
      className={cn("oc-surface-elevated relative flex h-full min-h-0 w-full flex-col overflow-hidden", className)}
      {...props}
    >
      <header
        data-slot="panel-chrome-header"
        className={cn(
          "flex h-9 shrink-0 items-center gap-2 border-b px-3 typography-ui-label text-foreground",
          headerClassName,
        )}
      >
        {title ? (
          <h2 data-slot="panel-chrome-title" className="min-w-0 flex-1 truncate font-medium">
            {title}
          </h2>
        ) : null}
        {actions ? (
          <div data-slot="panel-chrome-actions" className={cn("flex shrink-0 items-center gap-1", !title && "ms-auto")}>
            {actions}
          </div>
        ) : null}
      </header>

      <div data-slot="panel-chrome-body" className={cn("flex min-h-0 flex-1 flex-col", bodyClassName)}>
        <ScrollableOverlay useScrollShadow={scrollShadow} preventOverscroll disableHorizontal className="min-w-0 px-3 py-2">
          {children}
        </ScrollableOverlay>
      </div>
    </section>
  );
}

export interface ToolbarProps extends React.ComponentProps<"div"> {
  /** Groups the strip's controls for assistive technology (default true). */
  asToolbarRole?: boolean;
}

/**
 * A quiet control strip: fixed height, its own row, no shadow of its own —
 * the elevation belongs to the surface it sits on.
 */
export function Toolbar({ className, children, asToolbarRole = true, ...props }: ToolbarProps) {
  return (
    <div
      data-slot="toolbar"
      role={asToolbarRole ? "toolbar" : undefined}
      aria-orientation="horizontal"
      className={cn(
        "flex h-9 shrink-0 items-center gap-1 px-2 typography-ui-label text-muted-foreground",
        "overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
