// The public entry has to resolve at runtime as well as type-check (change
// add-ui-kit task 4.11). A missing re-export path is exactly what a consumer
// hits first, so the export surface is asserted by name.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import * as kit from "../src/index";

const EXPECTED_EXPORTS = [
  "cn",
  "UiKitProvider",
  "useUiKitStrings",
  "useUiKitDirection",
  "useIsRightToLeft",
  "DEFAULT_STRINGS",
  "Icon",
  "ProductIconProvider",
  "iconSpriteData",
  "Button",
  "buttonVariants",
  "Card",
  "CardHeader",
  "CardTitle",
  "CardContent",
  "Checkbox",
  "Collapsible",
  "CollapsibleTrigger",
  "CollapsibleContent",
  "Command",
  "CommandInput",
  "CommandList",
  "CommandEmpty",
  "CommandGroup",
  "CommandItem",
  "CommandSeparator",
  "CommandShortcut",
  "ContextMenu",
  "ContextMenuTrigger",
  "ContextMenuContent",
  "ContextMenuItem",
  "ContextMenuSeparator",
  "Dialog",
  "DialogTrigger",
  "DialogContent",
  "DialogHeader",
  "DialogFooter",
  "DialogTitle",
  "DialogDescription",
  "useConfirmDialog",
  "DropdownMenu",
  "DropdownMenuTrigger",
  "DropdownMenuContent",
  "DropdownMenuItem",
  "DropdownMenuLabel",
  "DropdownMenuRadioGroup",
  "DropdownMenuRadioItem",
  "DropdownMenuSeparator",
  "DropdownMenuSub",
  "DropdownMenuSubTrigger",
  "DropdownMenuSubContent",
  "dropdownTriggerVariants",
  "ErrorBoundary",
  "Form",
  "FormField",
  "FormMessage",
  "FormActions",
  "useFormField",
  "Input",
  "NumberInput",
  "OverlayScrollbar",
  "Radio",
  "ScrollableOverlay",
  "ScrollShadow",
  "Select",
  "SelectTrigger",
  "SelectValue",
  "SelectContent",
  "SelectGroup",
  "SelectLabel",
  "SelectItem",
  "SelectSeparator",
  "Skeleton",
  "Slot",
  "Switch",
  "Tabs",
  "Tab",
  "tabsTriggerVariants",
  "Textarea",
  "Toaster",
  "toast",
  "Tooltip",
  "TooltipTrigger",
  "TooltipContent",
  "TooltipProvider",
  "getDeviceInfo",
  "useDeviceInfo",
  "isRightToLeft",
  "useUiKitAlwaysShowScrollbars",
  "EmptyState",
  "HoverActionRow",
  "PanelChrome",
  "Toolbar",
  "SectionedPanel",
  "SectionedPanelSection",
  "FileView",
  "FileTree",
  "FileTreeRow",
  "FileTreeRowMenu",
  "FileTreeOverflowMenu",
  "FilePathHeader",
  "GitView",
  "GitChangesPanel",
  "GitChangeRow",
  "GitCommitBox",
  "GitNoRepositoryState",
  "GitDiscoveryErrorState",
  "GitCleanState",
  "DockSidebar",
  "clampDockSidebarWidth",
  "DOCK_SIDEBAR_DEFAULT_WIDTH",
  "DOCK_SIDEBAR_MIN_WIDTH",
  "DOCK_SIDEBAR_MAX_WIDTH",
  "DockTabs",
  "DockOutput",
  "useDockSidebarPeek",
  "useDockShellKeyboard",
  "isHeldOpen",
  "isPortalledPopup",
  "POPUP_SELECTOR",
  "beginLayoutAnimation",
  "cancelWhenLayoutSettled",
  "isLayoutAnimating",
  "LAYOUT_ANIMATION_EASING",
  "LAYOUT_ANIMATION_MS",
  "onLayoutAnimationStart",
  "prefersReducedMotion",
  "runWhenLayoutSettled",
] as const;

describe("@ttyx/ui-kit entry", () => {
  it.each(EXPECTED_EXPORTS)("exports %s", (name) => {
    expect(kit, `missing export: ${name}`).toHaveProperty(name);
    expect((kit as Record<string, unknown>)[name]).toBeDefined();
  });

  it("renders the provider and a primitive from the entry alone", () => {
    const { UiKitProvider, Button, Icon } = kit;
    render(
      <UiKitProvider strings={{ close: "Schließen" }}>
        <Button variant="outline">
          <Icon name="close" />
          Close
        </Button>
      </UiKitProvider>,
    );

    expect(screen.getByRole("button")).toHaveTextContent("Close");
    expect(document.querySelector("use")!.getAttribute("href")).toBe(
      "#kit-close",
    );
  });
});
