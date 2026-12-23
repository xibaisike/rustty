import type { ITerminalOptions } from "@xterm/xterm";
import { lazy, type ReactNode, Suspense } from "react";
import { AppearanceTokensDriver } from "./AppearanceTokensDriver";
import { ThemedTerminal } from "./components/terminal";
import type { ClientOptions, FlowControl } from "./components/terminal/xterm";
import { Env } from "./contants/env";
import { EditorThemeDriver } from "./EditorThemeDriver";
import { KitThemeDriver } from "./KitThemeDriver";
import { ProductIconThemeDriver } from "./ProductIconThemeDriver";
import { apiUrl, wsUrl } from "./server/endpoint";
import { defaultGeneralPreferences } from "./settings/general/store";
import { TerminalThemeDriver } from "./TerminalThemeDriver";
import { getTerminalTheme } from "./theme";

import "./utils/devMode";

const LazySessionLayout = lazy(() =>
  import("./components/session").then((module) => ({
    default: module.SessionLayout,
  })),
);

const clientOptions: ClientOptions = {
  rendererType: "webgl",
  disableLeaveAlert: false,
  disableResizeOverlay: false,
  enableZmodem: false,
  enableTrzsz: false,
  enableSixel: false,
  closeOnDisconnect: false,
  isWindows: false,
  unicodeVersion: "11",
  trzszDragInitTimeout: 300,
  localEcho: true,
  localEchoTimeoutMs: 200,
};
const termOptions: ITerminalOptions = {
  // The General section's documented defaults; ThemedTerminal overlays the
  // device's stored preferences on top of these.
  ...defaultGeneralPreferences(),
  rescaleOverlappingGlyphs: true,
  macOptionClickForcesSelection: true,
  theme: getTerminalTheme(),
  allowProposedApi: true,
  allowTransparency: true,
  scrollOnUserInput: false,
};
const flowControl: FlowControl = {
  limit: 100000,
  highWater: 10,
  lowWater: 4,
};

export default function App() {
  // Derived per render so the endpoint resolved in `main.tsx` is the one in
  // use; the desktop shell's base changes only across a reload.
  const wsBase = wsUrl("/ws");
  const tokenUrl = apiUrl("/token");

  if (Env.mode === Env.APP_MODE.Session || Env.mode === Env.APP_MODE.Desktop) {
    return (
      <AppShell>
        <Suspense fallback={null}>
          <LazySessionLayout
            wsBase={wsBase}
            tokenUrl={tokenUrl}
            clientOptions={clientOptions}
            termOptions={termOptions}
            flowControl={flowControl}
          />
        </Suspense>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <ThemedTerminal
        id="terminal-container"
        wsUrl={`${wsBase}${window.location.search}`}
        tokenUrl={tokenUrl}
        clientOptions={clientOptions}
        termOptions={termOptions}
        flowControl={flowControl}
      />
    </AppShell>
  );
}

/**
 * The desktop shell overlays the native macOS title bar (traffic lights float
 * over the content), so it reserves that band and turns it into a drag region.
 * A browser opening the same URL never carries `shell=tauri`.
 */
function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className={Env.isTauriShell ? "ttyd-app ttyd-app--tauri" : "ttyd-app"}>
      {Env.isTauriShell ? (
        <div className="ttyd-titlebar-drag" data-tauri-drag-region />
      ) : null}
      <KitThemeDriver />
      <AppearanceTokensDriver />
      <EditorThemeDriver />
      <TerminalThemeDriver />
      <ProductIconThemeDriver>{children}</ProductIconThemeDriver>
    </div>
  );
}
