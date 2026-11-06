import React from "react";
import { createPortal } from "react-dom";
import { getZoneBody, useZoneBody, type PaneHost } from "../../zone/zoneHosts";

type HostParent = HTMLElement & {
  moveBefore?: (node: Node, child: Node | null) => void;
};

/**
 * Renders a keep-alive surface into the body of the host it is homed in
 * (port of the reference `MovablePane`): the content lives in one detached
 * element for the pane's whole life, and changing `host` moves that element,
 * so React keeps the component and the DOM keeps its state — the editor its
 * text and undo, the terminal its scrollback and cursor. `moveBefore` keeps
 * focus, scroll and selection through the move where the webview has it; the
 * `appendChild` fallback refocuses the pane's element when the move took the
 * focus elsewhere.
 *
 * The element is `display: contents`, so the pane's own wrapper is laid out
 * by the host body as if it were a direct child.
 */
export const MovablePane: React.FC<{
  host: PaneHost;
  children: React.ReactNode;
}> = ({ host, children }) => {
  const [node] = React.useState(() => {
    const element = document.createElement("div");
    element.style.display = "contents";
    return element;
  });
  const hostElement = useZoneBody(host);

  React.useLayoutEffect(() => {
    // The frame registers its body from a ref, earlier in the same commit, so
    // a pane lands in its final host on first attach.
    const parent: HostParent | null = hostElement ?? getZoneBody(host);
    if (!parent) {
      node.remove();
      return;
    }
    if (node.parentElement === parent) return;
    const focused = document.activeElement;
    if (parent.moveBefore && node.isConnected) {
      parent.moveBefore(node, null);
    } else {
      parent.append(node);
    }
    if (
      focused instanceof HTMLElement &&
      node.contains(focused) &&
      document.activeElement !== focused
    ) {
      focused.focus({ preventScroll: true });
    }
  }, [hostElement, node, host]);

  React.useLayoutEffect(() => () => node.remove(), [node]);

  return createPortal(children, node);
};
