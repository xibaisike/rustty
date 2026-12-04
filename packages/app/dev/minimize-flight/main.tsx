import {
  DockFloatingBar,
  DockZoneFrame,
  UiKitProvider,
} from "@ttyx/ui-kit";
import "@ttyx/ui-kit/styles.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

function StubBody({ label }: { label: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#1e2a44";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#7fd1ff";
    ctx.font = "16px monospace";
    ctx.fillText(`${label} ~ live pane`, 16, 40);
    ctx.fillStyle = "#ffcf6b";
    ctx.fillRect(16, 60, 220, 10);
  }, [label]);
  return (
    <div style={{ padding: 12, display: "grid", gap: 8 }}>
      <canvas ref={canvasRef} width={360} height={120} />
      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6 }}>
        {label} content stays mounted while minimized.
      </p>
    </div>
  );
}

function Harness() {
  const [floatMin, setFloatMin] = useState(false);
  const [dockMin, setDockMin] = useState(false);
  const [dockOpen, setDockOpen] = useState(true);

  const items = [
    ...(floatMin ? [{ key: "float", label: "Floating", icon: null }] : []),
    ...(dockMin && dockOpen ? [{ key: "right", zone: "right" as const }] : []),
  ];
  const restore = useCallback((key: string) => {
    if (key === "float") setFloatMin(false);
    if (key === "right") setDockMin(false);
  }, []);

  return (
    <div className="ttyd-shell" style={{ height: "100vh", padding: 16 }}>
      <div
        data-workspace-row
        style={{ display: "flex", gap: 8, height: "100%" }}
      >
        <div
          data-workspace-dock
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            background: "var(--background)",
            borderRadius: 12,
            padding: 16,
          }}
        >
          <h1 style={{ fontSize: 18, margin: 0 }}>Minimize flight harness</h1>
          <p style={{ fontSize: 13 }}>
            Press minimize on either panel; the card flies into the bottom bar.
          </p>
        </div>
        <DockZoneFrame
          zone="right"
          open={dockOpen}
          expanded={false}
          minimized={dockMin}
          ariaLabel="Changes zone"
          onClose={() => setDockOpen(false)}
          onToggleExpanded={() => {}}
          onMinimize={() => setDockMin(true)}
        >
          <StubBody label="Changes" />
        </DockZoneFrame>
      </div>

      <DockZoneFrame
        zone="float"
        variant="floating"
        open
        expanded={false}
        minimized={floatMin}
        floatingRect={{ x: 120, y: 120, width: 420, height: 320 }}
        ariaLabel="Floating zone"
        name="Floating"
        onClose={() => {}}
        onToggleExpanded={() => {}}
        onMinimize={() => setFloatMin(true)}
        onRectCommit={() => {}}
      >
        <StubBody label="Floating" />
      </DockZoneFrame>

      <DockFloatingBar items={items} onRestore={restore} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <UiKitProvider>
    <Harness />
  </UiKitProvider>,
);