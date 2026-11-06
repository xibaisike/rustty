import { DndContext } from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";

// Dependency smoke test (task 1.1): the three pinned @dnd-kit packages
// resolve, typecheck, and a sortable item renders and stays interactive
// in this app's React 19 + jsdom pipeline.
function SortableProbe({ id, onClick }: { id: string; onClick: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id });
  // Rail usage pattern (task 2.x): the sortable attributes go on the icon
  // button itself, so one node is both the button and the drag activator.
  return (
    <button
      type="button"
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...attributes}
      {...listeners}
      onClick={onClick}
    >
      {id}
    </button>
  );
}

afterEach(() => cleanup());

describe("@dnd-kit render smoke", () => {
  test("sortable item renders and clicks through", () => {
    let clicks = 0;
    render(
      <DndContext>
        <SortableContext
          items={["a", "b"]}
          strategy={verticalListSortingStrategy}
        >
          <SortableProbe id="a" onClick={() => (clicks += 1)} />
          <SortableProbe id="b" onClick={() => (clicks += 1)} />
        </SortableContext>
      </DndContext>,
    );
    const itemA = screen.getByRole("button", { name: "a" });
    fireEvent.click(itemA);
    expect(clicks).toBe(1);
    expect(itemA.getAttribute("aria-roledescription")).toBe("sortable");
  });
});
