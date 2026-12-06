// derived from: openchamber/packages/ui/src/components/ui/context-menu.tsx @ 2b94db847
// Adaptation: the Electron `app-region-no-drag` class on the positioner is
// dropped; the menu shares dropdown-menu's styles and navigation helpers.
import * as React from "react";
import { ContextMenu as BaseContextMenu } from "@base-ui/react/context-menu";

import { cn } from "../lib/utils";
import { GlassRedrawGuard } from "./glass-redraw-guard";
import { handleDropdownNavigationKey } from "./dropdown-navigation";
import { dropdownMenuItemClass, dropdownMenuPopupClass, dropdownMenuSeparatorClass } from "./dropdown-menu.styles";

function ContextMenu({ ...props }: React.ComponentProps<typeof BaseContextMenu.Root>) {
  return <BaseContextMenu.Root {...props} />;
}

function ContextMenuTrigger({ ...props }: React.ComponentProps<typeof BaseContextMenu.Trigger>) {
  return <BaseContextMenu.Trigger {...props} />;
}

type ContentProps = {
  className?: string;
  positionerClassName?: string;
  children?: React.ReactNode;
} & React.ComponentProps<typeof BaseContextMenu.Popup>;

function ContextMenuContent({ className, positionerClassName, children, style, onKeyDown, ...props }: ContentProps) {
  const handleKeyDown: NonNullable<React.ComponentProps<typeof BaseContextMenu.Popup>["onKeyDown"]> = (event) => {
    onKeyDown?.(event);
    handleDropdownNavigationKey(event, (navigationKey) => {
      event.currentTarget.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: navigationKey,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  };

  return (
    <BaseContextMenu.Portal>
      <BaseContextMenu.Positioner className={cn("z-[120]", positionerClassName)}>
        <BaseContextMenu.Popup
          data-slot="dropdown-menu-content"
          style={{
            color: "var(--surface-elevated-foreground)",
            ...style,
          }}
          className={cn(dropdownMenuPopupClass, className)}
          {...props}
          onKeyDown={handleKeyDown}
        >
          {children}
          <GlassRedrawGuard />
        </BaseContextMenu.Popup>
      </BaseContextMenu.Positioner>
    </BaseContextMenu.Portal>
  );
}

function ContextMenuItem({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<typeof BaseContextMenu.Item> & {
  /** Destructive entries render in the shared `data-[variant=destructive]`
   *  styling, mirroring `DropdownMenuItem`. */
  variant?: "default" | "destructive";
}) {
  return (
    <BaseContextMenu.Item
      data-variant={variant}
      className={cn(dropdownMenuItemClass, className)}
      {...props}
    />
  );
}

function ContextMenuSeparator({ className, ...props }: React.ComponentProps<typeof BaseContextMenu.Separator>) {
  return <BaseContextMenu.Separator className={cn(dropdownMenuSeparatorClass, className)} {...props} />;
}

export { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger };
