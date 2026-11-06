// derived from: openchamber/packages/ui/src/components/ui/ScrollableOverlay.tsx @ 2b94db847
// Adaptations (change add-ui-kit, task 4.7; overlay branch restored as the
// follow-up named in design.md Decision 3): the store-coupled visibility flag
// is not read from a store — `OverlayScrollbar` falls back to the
// `UiKitProvider` `alwaysShowScrollbars` seam, so all upstream props
// (`minThumbSize`, `hideDelayMs`, `scrollbarClassName`, `userIntentOnly`,
// `verticalTrackStart`) are kept. The `useScrollShadow` branch is unchanged.
import React from "react";

import { cn } from "../lib/utils";
import { OverlayScrollbar } from "./OverlayScrollbar";
import { ScrollShadow } from "./ScrollShadow";

type ScrollableOverlayProps = React.HTMLAttributes<HTMLElement> & {
  minThumbSize?: number;
  hideDelayMs?: number;
  as?: React.ElementType;
  outerClassName?: string;
  scrollbarClassName?: string;
  disableHorizontal?: boolean;
  observeMutations?: boolean;
  fillContainer?: boolean;
  /** Prevent scroll from propagating to parent when at boundaries */
  preventOverscroll?: boolean;
  useScrollShadow?: boolean;
  scrollShadowSize?: number;
  /** Suppress the top fade (e.g. when sticky headers sit at the top edge). */
  hideTopScrollShadow?: boolean;
  /** Suppress the bottom fade while retaining scroll-state tracking. */
  hideBottomScrollShadow?: boolean;
  /** Only reveal the thumb on recent user input. */
  userIntentOnly?: boolean;
  /** Pixels kept clear above the vertical scrollbar track. */
  verticalTrackStart?: number;
  /** Forwarded to the inner element (e.g. textarea). */
  disabled?: boolean;
};

export const ScrollableOverlay = React.forwardRef<HTMLElement, ScrollableOverlayProps>(
  function ScrollableOverlay(
    {
      className,
      outerClassName,
      children,
      style,
      minThumbSize,
      hideDelayMs,
      as: Component = "div",
      scrollbarClassName,
      disableHorizontal = false,
      observeMutations = true,
      fillContainer = true,
      preventOverscroll = false,
      useScrollShadow = false,
      scrollShadowSize,
      hideTopScrollShadow = false,
      hideBottomScrollShadow = false,
      userIntentOnly = false,
      verticalTrackStart,
      ...rest
    },
    ref,
  ) {
    const containerRef = React.useRef<HTMLElement | null>(null);

    React.useImperativeHandle(ref, () => containerRef.current as HTMLElement, []);

    const containerClass = cn(
      "overlay-scrollbar-target overlay-scrollbar-container",
      preventOverscroll && "overscroll-none",
      fillContainer ? "flex-1 min-h-0 w-full" : "flex-none w-full h-auto",
      disableHorizontal ? "overflow-y-auto overflow-x-hidden" : "overflow-auto",
      className,
    );

    return (
      <div
        className={cn(
          "overlay-scrollbar-wrapper relative flex flex-col min-h-0 w-full overflow-hidden",
          preventOverscroll && "overscroll-none",
          outerClassName,
        )}
      >
        {useScrollShadow ? (
          <ScrollShadow
            as={Component}
            ref={containerRef as React.Ref<HTMLElement>}
            size={scrollShadowSize}
            hideTopShadow={hideTopScrollShadow}
            hideBottomShadow={hideBottomScrollShadow}
            className={containerClass}
            style={style as React.CSSProperties}
            observeMutations={observeMutations}
            {...rest}
          >
            {children}
          </ScrollShadow>
        ) : (
          <Component ref={containerRef as React.Ref<HTMLElement>} className={containerClass} style={style} {...rest}>
            {children}
          </Component>
        )}
        <OverlayScrollbar
          containerRef={containerRef}
          minThumbSize={minThumbSize}
          hideDelayMs={hideDelayMs}
          className={scrollbarClassName}
          disableHorizontal={disableHorizontal}
          observeMutations={observeMutations}
          userIntentOnly={userIntentOnly}
          verticalTrackStart={verticalTrackStart}
        />
      </div>
    );
  },
);

ScrollableOverlay.displayName = "ScrollableOverlay";
