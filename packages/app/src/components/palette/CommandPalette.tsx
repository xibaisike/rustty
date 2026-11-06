/**
 * Adapter — the command palette's View bound to the app's palette controller
 * (add-workspace-content-search, design D7 + spec tasks 5.2/5.6). The kit is
 * the surface (`@ttyx/ui-kit` `CommandPalette` renders the overlay, owns the
 * combobox/listbox DOM and the focus-on-open wiring); this adapter feeds it
 * the controller's snapshot and routes its callbacks back to the model behind
 * `useCommandPaletteController`. Nothing here fetches or duplicates state.
 */

import { CommandPalette as CommandPaletteView } from "@ttyx/ui-kit";
import { useCommandPaletteController } from "../../controller/CommandPaletteController";

export function CommandPalette() {
  const palette = useCommandPaletteController();

  return (
    <CommandPaletteView
      open={palette.isOpen}
      query={palette.query}
      entries={palette.entries}
      highlight={palette.highlight}
      message={palette.message}
      searching={palette.searching}
      onQueryChange={palette.setQuery}
      onDismiss={palette.dismiss}
      onActivate={(entry) => {
        const full = palette.entries.find(
          (candidate) => candidate.id === entry.id,
        );
        if (full) palette.activate(full);
      }}
      onActivateHighlighted={palette.activateHighlighted}
      onMoveHighlight={palette.moveHighlight}
      onSetHighlight={palette.setHighlight}
    />
  );
}
