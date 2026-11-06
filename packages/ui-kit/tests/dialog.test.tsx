// Dialog and confirm dialog (change add-ui-kit task 4.5). Covers spec
// "Primitive API and Behavior Parity" (keyboard behaviour is inherited from
// the headless layer), "Internationalization Seam", and the scroll-lock marker.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { UiKitProvider } from "../src/i18n";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../src/components/dialog";
import { useConfirmDialog } from "../src/components/confirm-dialog";

function Demo({ initialOpen = false, onOpenChange }: { initialOpen?: boolean; onOpenChange?: (open: boolean) => void } = {}) {
  const [open, setOpen] = useState(initialOpen);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange?.(next);
      }}
    >
      <DialogTrigger>Open</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete session</DialogTitle>
          <DialogDescription>This cannot be undone.</DialogDescription>
        </DialogHeader>
        <input aria-label="Name" />
        <DialogFooter>
          <button type="button">Cancel</button>
          <button type="button">Delete</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

describe("Dialog", () => {
  it("renders dialog semantics with title and description", async () => {
    const user = userEvent.setup();
    render(<Demo />);

    await user.click(screen.getByRole("button", { name: "Open" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Delete session")).toBeInTheDocument();
    expect(within(dialog).getByText("This cannot be undone.")).toBeInTheDocument();
    expect(dialog).toHaveAccessibleName("Delete session");
  });

  it("keeps focus inside the window and prefers its first text field", async () => {
    const user = userEvent.setup();
    render(<Demo />);

    await user.click(screen.getByRole("button", { name: "Open" }));
    const dialog = await screen.findByRole("dialog");

    // The initial-focus rule lands on the text entry, not the close cross.
    await waitFor(() => expect(within(dialog).getByRole("textbox")).toHaveFocus());

    // Tab walks the dialog's own controls, in order.
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    const del = within(dialog).getByRole("button", { name: "Delete" });
    const close = within(dialog).getByRole("button", { name: "Close" });

    await user.tab();
    expect(cancel).toHaveFocus();
    await user.tab();
    expect(del).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();

    // The page behind is out of the accessibility tree while the window is
    // open, which is what keeps tab and screen readers from reaching it.
    expect(screen.queryByRole("button", { name: "Open" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open", hidden: true })).toBeInTheDocument();
  });

  it("dismisses on Escape, as the headless primitive does", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<Demo initialOpen onOpenChange={onOpenChange} />);

    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("locks document scrolling for as long as it is open", async () => {
    const user = userEvent.setup();
    render(<Demo />);

    expect(document.documentElement).not.toHaveClass("oc-dialog-open");
    await user.click(screen.getByRole("button", { name: "Open" }));
    await screen.findByRole("dialog");
    expect(document.documentElement).toHaveClass("oc-dialog-open");

    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.documentElement).not.toHaveClass("oc-dialog-open"));
  });

  it("labels the close control from the provider, English by default", async () => {
    const user = userEvent.setup();
    render(<Demo />);
    await user.click(screen.getByRole("button", { name: "Open" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("takes the close label from provider overrides", async () => {
    const user = userEvent.setup();
    render(
      <UiKitProvider strings={{ close: "Schließen" }}>
        <Demo />
      </UiKitProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Open" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Schließen" })).toBeInTheDocument();
  });

  it("puts the layer class on the fixed stacking layer", async () => {
    render(
      <Dialog open>
        <DialogContent layerClassName="z-[70]">
          <DialogTitle>Layered</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    const dialog = await screen.findByRole("dialog");
    expect(dialog.parentElement!.className).toContain("z-[70]");
  });

  it("shows no close control when showCloseButton is false", async () => {
    render(
      <Dialog open>
        <DialogContent showCloseButton={false}>
          <DialogTitle>Bare</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("returns focus to the trigger when it closes", async () => {
    const user = userEvent.setup();
    render(<Demo />);
    const trigger = screen.getByRole("button", { name: "Open" });

    await user.click(trigger);
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");

    await waitFor(() => expect(trigger).toHaveFocus());
  });
});

function ConfirmHost({ onAnswer }: { onAnswer: (choice: boolean) => void }) {
  const { confirm, dialog } = useConfirmDialog();
  return (
    <>
      <button
        type="button"
        onClick={() => {
          void confirm({ title: "Remove worktree", message: "Deletes the directory.", action: "Remove" }).then(onAnswer);
        }}
      >
        Ask
      </button>
      <button
        type="button"
        onClick={() => {
          void confirm({ title: "Discard", message: "Gone.", action: "Discard", destructive: true, decline: "Keep" }).then(onAnswer);
        }}
      >
        Ask destructive
      </button>
      {dialog}
    </>
  );
}

describe("useConfirmDialog", () => {
  it("resolves true when the action is taken", async () => {
    const onAnswer = vi.fn();
    const user = userEvent.setup();
    render(<ConfirmHost onAnswer={onAnswer} />);

    await user.click(screen.getByRole("button", { name: "Ask" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(true));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("resolves false on the default cancel label, and on a given decline label", async () => {
    const onAnswer = vi.fn();
    const user = userEvent.setup();
    render(<ConfirmHost onAnswer={onAnswer} />);

    await user.click(screen.getByRole("button", { name: "Ask" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onAnswer).toHaveBeenLastCalledWith(false));

    await user.click(screen.getByRole("button", { name: "Ask destructive" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(onAnswer).toHaveBeenLastCalledWith(false));
  });

  it("resolves false when dismissed with Escape", async () => {
    const onAnswer = vi.fn();
    const user = userEvent.setup();
    render(<ConfirmHost onAnswer={onAnswer} />);

    await user.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");

    await waitFor(() => expect(onAnswer).toHaveBeenLastCalledWith(false));
  });

  it("gives a destructive question a destructive action button", async () => {
    const user = userEvent.setup();
    render(<ConfirmHost onAnswer={() => {}} />);

    await user.click(screen.getByRole("button", { name: "Ask destructive" }));
    const dialog = await screen.findByRole("dialog");
    const action = within(dialog).getByRole("button", { name: "Discard" });

    expect(action.className).toContain("oc-raised-button");
    expect(action.className).toContain("var(--status-error)");
  });

  it("answers a superseded question with no", async () => {
    const onAnswer = vi.fn();
    const user = userEvent.setup();
    render(<ConfirmHost onAnswer={onAnswer} />);

    await user.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findByRole("dialog");
    // The page behind an open dialog is inert, so this click is not an
    // accessible one; fire it the way a stray programmatic click would land.
    const second = screen.getByRole("button", { name: "Ask destructive", hidden: true });
    fireEvent.click(second);

    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(false));
    expect(await screen.findByRole("dialog")).toHaveAccessibleName("Discard");
  });

  it("never leaves a caller waiting when the host unmounts", async () => {
    const onAnswer = vi.fn();
    const user = userEvent.setup();
    const view = render(<ConfirmHost onAnswer={onAnswer} />);

    await user.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findByRole("dialog");

    act(() => view.unmount());

    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(false));
  });
});
