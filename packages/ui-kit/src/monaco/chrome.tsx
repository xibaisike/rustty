// Shared chrome for the editor surfaces: an optional header row above the
// canvas, the loading skeleton while the runtime resolves, and the
// kit-styled error state when the artifact cannot load. The overlays cover the
// canvas only — the header keeps naming the document while it is loading or
// when the runtime failed. Kept internal — not part of the ./monaco export
// surface.

import type { CSSProperties, ReactNode } from "react";
import { Skeleton } from "../components/skeleton";
import { cn } from "../lib/utils";

export type EditorMountState = "loading" | "ready" | "error";

export function EditorChrome({
  state,
  header,
  loadingLabel,
  errorTitle,
  errorDescription,
  className,
  style,
  children,
}: {
  state: EditorMountState;
  /** Anatomy above the canvas, normally an `EditorHeader`. */
  header?: ReactNode;
  loadingLabel: string;
  errorTitle: string;
  errorDescription: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-card",
        className,
      )}
      style={style}
    >
      {header}
      <div data-slot="editor-chrome-body" className="relative min-h-0 flex-1">
        {children}
        {state === "loading" && (
          <div
            aria-label={loadingLabel}
            className="absolute inset-0 flex items-center justify-center"
          >
            <Skeleton className="absolute inset-0 rounded-none" />
            <span className="relative text-muted-foreground text-[13px]">
              {loadingLabel}
            </span>
          </div>
        )}
        {state === "error" && (
          <div
            role="alert"
            className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-card px-6 text-center"
          >
            <p className="text-sm font-medium text-foreground">{errorTitle}</p>
            <p className="max-w-md text-[13px] text-muted-foreground">
              {errorDescription}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
