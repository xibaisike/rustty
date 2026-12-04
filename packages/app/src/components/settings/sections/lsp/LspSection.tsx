import { Switch } from "@ttyx/ui-kit";
import { useEffect, useSyncExternalStore } from "react";

import { useLspCatalog } from "../../../../controller/LspCatalogController";
import { lspCatalogModel } from "../../../../models/LspCatalogModel";
import {
  getLspEnablement,
  resetLspEnablement,
  setLspEnabled,
  subscribeLspEnablement,
} from "../../../../settings/lspEnablement";
import type { LspServer } from "../../../../utils/lspApi";

/** The extensions a preset claims, as the row displays them (`.rs, .toml`). */
function coveredExtensions(server: LspServer): string {
  return Object.keys(server.languages)
    .map((extension) => `.${extension}`)
    .join(", ");
}

/**
 * One read-only catalog row: the server's name, the extensions it claims, its
 * detection status (and, while missing, how to install it), plus the
 * per-device enable switch. Nothing here creates or edits a preset — the
 * registry is server configuration (design D2/D7).
 *
 * A preset whose CLI was not detected cannot run, so its switch reads off and
 * is disabled until a fresh detection finds it; the stored device preference
 * is kept untouched and applies again once the server is detected.
 */
function LspRow({
  server,
  checking,
  enabled,
  onEnabledChange,
}: {
  server: LspServer;
  checking: boolean;
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
}) {
  const missing = server.detected === null;
  const statusId = `lsp-status-${server.id}`;
  return (
    <li className="ttyd-settings__item" data-testid={`lsp-row-${server.id}`}>
      <div className="ttyd-settings__item-main">
        <span className="ttyd-settings__item-title">{server.name}</span>
        <span className="ttyd-settings__item-meta">
          {coveredExtensions(server)}
        </span>
        <span
          className="ttyd-settings__item-meta"
          id={statusId}
          data-testid={statusId}
        >
          {checking ? "checking…" : (server.detected ?? "not found on PATH")}
        </span>
        {missing ? (
          <span className="ttyd-settings__item-meta">
            Stays off until the server is detected.
          </span>
        ) : null}
        {!checking && missing && server.install ? (
          <span className="ttyd-settings__item-meta">
            Install with <code>{server.install.command}</code> ·{" "}
            <a
              href={server.install.docsUrl}
              target="_blank"
              rel="noreferrer noopener"
            >
              Documentation
            </a>
          </span>
        ) : null}
      </div>
      <Switch
        checked={missing ? false : enabled}
        disabled={missing}
        onCheckedChange={onEnabledChange}
        aria-label={`Enable ${server.name}`}
        aria-describedby={missing ? statusId : undefined}
      />
    </li>
  );
}

/**
 * The LSP tab: the server's catalog as read-only rows with a per-device enable
 * switch (task 6.2, design D7). Detection status is refetched every time the
 * section opens — the registry can change on the server between visits — while
 * the enablement switches apply immediately and persist through the
 * `ttyd-lsp-enabled` store. A preset attaches to editors only when it is both
 * enabled and detected.
 */
export function LspSection() {
  const catalog = useLspCatalog();
  // Subscribe to the device store so a toggle here and any other surface stay
  // in sync; the snapshot is the overrides map (reference-stable per write).
  const enablement = useSyncExternalStore(
    subscribeLspEnablement,
    getLspEnablement,
    getLspEnablement,
  );

  useEffect(() => {
    // Fresh detection per open; `main.tsx` already covered app start.
    void lspCatalogModel.refresh();
  }, []);

  const checking = catalog.status === "idle" || catalog.status === "loading";
  const servers = catalog.servers;
  const overrideCount = Object.keys(enablement).length;

  return (
    <div className="ttyd-settings__section" data-testid="settings-lsp">
      <header className="ttyd-settings__section-head">
        <div>
          <h3 className="ttyd-settings__section-label">Language servers</h3>
          <p className="ttyd-settings__hint">
            Served by this ttyx server's registry. Files attach to a server only
            when its preset is both detected on the server and enabled here; a
            server that is not detected stays off until it is installed.
          </p>
        </div>
        <div className="ttyd-settings__actions">
          <button
            type="button"
            className="ttyd-settings__button ttyd-settings__button--destructive"
            data-testid="lsp-reset"
            disabled={overrideCount === 0}
            onClick={() => resetLspEnablement()}
          >
            Reset LSP settings
          </button>
        </div>
      </header>

      {catalog.status === "unavailable" ? (
        <div className="ttyd-settings__catalog-unavailable" role="note">
          <p className="ttyd-settings__hint">
            The language-server catalog could not be loaded. Editors keep their
            syntax-only behavior; other features are unaffected.
            {catalog.error ? ` (${catalog.error.message})` : ""}
          </p>
          <div className="ttyd-settings__actions">
            <button
              type="button"
              className="ttyd-settings__button"
              onClick={() => catalog.refresh()}
            >
              Retry
            </button>
          </div>
        </div>
      ) : null}

      {checking && servers.length === 0 ? (
        <p className="ttyd-settings__hint">Checking for language servers…</p>
      ) : null}

      {catalog.status === "ready" && servers.length === 0 ? (
        <p className="ttyd-settings__hint" data-testid="lsp-empty">
          No language servers are configured on this server. The registry is
          server configuration (<code>--lsp-config</code>), so presets are added
          by the operator rather than in this dialog.
        </p>
      ) : null}

      {servers.length > 0 ? (
        <ul className="ttyd-settings__list">
          {servers.map((server) => (
            <LspRow
              key={server.id}
              server={server}
              checking={checking}
              enabled={enablement[server.id] !== false}
              onEnabledChange={(enabled) => setLspEnabled(server.id, enabled)}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}
