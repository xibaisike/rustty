import "./polyfills";
import "whatwg-fetch";
import "./style/kit.css";

import { createRoot } from "react-dom/client";

import App from "./App";
import { startAppExtensionHosts } from "./extensionHost/appHosts";
import { lspCatalogModel } from "./models/LspCatalogModel";
import { themeCatalogModel } from "./models/ThemeCatalogModel";
import { isServerAvailable, resolveServerEndpoint } from "./server/endpoint";
import "./style/index.scss";

// Resolve the server endpoint before the first render: the catalog fetches and
// every URL builder read it, and the desktop shell's offline mode must not fire
// requests at the asset origin.
async function boot(): Promise<void> {
  await resolveServerEndpoint();

  // Kick off the one-per-session catalog fetches; the first render uses the
  // kit's default appearance and syntax-only editors, and each catalog applies
  // when it lands. Only the LSP catalog's Settings section refetches on open.
  if (isServerAvailable()) {
    void themeCatalogModel.load();
    void lspCatalogModel.load();
    // Reads the server's opt-in; nothing attaches while it is off.
    void startAppExtensionHosts();
  }

  createRoot(document.getElementById("root")!).render(<App />);
}

void boot();
