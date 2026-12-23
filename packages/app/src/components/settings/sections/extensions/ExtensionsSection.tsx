import { Tab, Tabs } from "@ttyx/ui-kit";
import { useEffect, useState, useSyncExternalStore } from "react";

import { appExtensionHosts } from "../../../../extensionHost/appHosts";
import {
  extensionHostBuiltinRoot,
  extensionHostExtensionsRoot,
} from "../../../../extensionHost/hostSessions";
import { type ExtensionRoots, extensionDisplay } from "./extensionDisplay";
import { MarketplaceView } from "./MarketplaceView";

/** What the section shows: what is installed, and what the registry lists. */
const VIEWS = [
  { value: "installed", label: "Installed" },
  { value: "marketplace", label: "Marketplace" },
] as const;

type View = (typeof VIEWS)[number]["value"];

/** The partition's kinds, under the names the dialog gives them. */
const KIND_TABS = [
  { value: "worker", label: "Browser", kind: "browser" },
  { value: "node", label: "Node", kind: "node" },
] as const;

type KindTab = (typeof KIND_TABS)[number]["value"];

/** The roots the resource route serves extension files from. */
const roots = (): ExtensionRoots => ({
  extensionsRoot: extensionHostExtensionsRoot(),
  builtinRoot: extensionHostBuiltinRoot(),
});

function ExtensionRow({
  description,
  kind,
  reason,
}: {
  description: unknown;
  kind?: string;
  reason?: string;
}) {
  const display = extensionDisplay(description, roots());
  return (
    <li
      className="ttyd-settings__item"
      data-testid={`extension-row-${display.id}`}
    >
      {display.iconUrl === null ? null : (
        <img
          className="ttyd-settings__item-icon"
          src={display.iconUrl}
          alt=""
          data-testid={`extension-icon-${display.id}`}
        />
      )}
      <div className="ttyd-settings__item-main">
        <span className="ttyd-settings__item-title">{display.name}</span>
        <span className="ttyd-settings__item-meta">
          {display.publisher} · {display.version}
          {kind === undefined ? "" : ` · ${kind}`}
        </span>
        {reason === undefined ? null : (
          <span className="ttyd-settings__item-meta">{reason}</span>
        )}
      </div>
    </li>
  );
}

/**
 * Settings → Extensions: the installed extensions the server's scan reported,
 * under a browser tab and a node tab, beside the marketplace the registry
 * lists. The installed list is the hosts' own scan, so it names exactly what
 * they were initialized with — the section never scans on its own account.
 *
 * Opening it asks for a scan only when none was obtained and none was refused:
 * the hosts scan at app start while the opt-in is on, and with it off the
 * dialog still lists what is installed without starting a session. A scan
 * already held is left alone, so opening Settings never ends a running host.
 *
 * An extension no kind can load is listed under "Not hosted" with the reason
 * it resolved to none, and a scan that could not be obtained is reported as
 * unavailable — never as an empty list (task 5.2).
 */
export function ExtensionsSection() {
  const hosts = appExtensionHosts();
  const state = useSyncExternalStore(hosts.subscribe, hosts.state, hosts.state);
  const [view, setView] = useState<View>("installed");
  const [tab, setTab] = useState<KindTab>("worker");

  // biome-ignore lint/correctness/useExhaustiveDependencies: opening the section is the only trigger; a state change must not ask again
  useEffect(() => {
    const current = hosts.state();
    if (current.scan === null && current.unavailable === null) {
      void hosts.rebootstrap();
    }
  }, []);

  return (
    <div className="ttyd-settings__section" data-testid="settings-extensions">
      <header className="ttyd-settings__section-head">
        <div>
          <h3 className="ttyd-settings__section-label">Extensions</h3>
          <p className="ttyd-settings__hint">
            Installed on this ttyx server, listed by the kind that hosts them.
            The marketplace installs and removes extensions from the registry
            this server is configured with.
          </p>
        </div>
      </header>

      <Tabs
        value={view}
        onValueChange={(value) =>
          setView(value === "marketplace" ? "marketplace" : "installed")
        }
        aria-label="Extensions views"
      >
        {VIEWS.map(({ value, label }) => (
          <Tab
            key={value}
            id={`extensions-view-${value}`}
            value={value}
            aria-controls={`extensions-view-panel-${value}`}
          >
            {label}
          </Tab>
        ))}
      </Tabs>

      {view === "marketplace" ? (
        <div
          role="tabpanel"
          id="extensions-view-panel-marketplace"
          aria-labelledby="extensions-view-marketplace"
          data-testid="extensions-view-marketplace"
        >
          <MarketplaceView />
        </div>
      ) : (
        <div
          role="tabpanel"
          id="extensions-view-panel-installed"
          aria-labelledby="extensions-view-installed"
          data-testid="extensions-view-installed"
        >
          <InstalledView
            state={state}
            tab={tab}
            setTab={setTab}
            hosts={hosts}
          />
        </div>
      )}
    </div>
  );
}

function InstalledView({
  state,
  tab,
  setTab,
  hosts,
}: {
  state: ReturnType<ReturnType<typeof appExtensionHosts>["state"]>;
  tab: KindTab;
  setTab: (tab: KindTab) => void;
  hosts: ReturnType<typeof appExtensionHosts>;
}) {
  const partition = state.partition;
  return (
    <>
      {state.unavailable !== null ? (
        <div
          className="ttyd-settings__catalog-unavailable"
          role="note"
          data-testid="extensions-unavailable"
        >
          <p className="ttyd-settings__hint">
            The installed-extension list could not be loaded, so this is not an
            empty list. The hosts keep the sessions they have; other features
            are unaffected. ({state.unavailable})
          </p>
          <div className="ttyd-settings__actions">
            <button
              type="button"
              className="ttyd-settings__button"
              onClick={() => void hosts.rebootstrap()}
            >
              Retry
            </button>
          </div>
        </div>
      ) : partition === null ? (
        <p className="ttyd-settings__hint">
          Checking for installed extensions…
        </p>
      ) : (
        <>
          <Tabs
            value={tab}
            onValueChange={(value) =>
              setTab(value === "node" ? "node" : "worker")
            }
            aria-label="Extension kinds"
          >
            {KIND_TABS.map(({ value, label }) => (
              <Tab
                key={value}
                id={`extensions-tab-${value}`}
                value={value}
                aria-controls={`extensions-panel-${value}`}
              >
                {label}
              </Tab>
            ))}
          </Tabs>

          {KIND_TABS.map(({ value, kind }) => {
            const extensions = partition[value];
            return (
              <div
                key={value}
                role="tabpanel"
                id={`extensions-panel-${value}`}
                aria-labelledby={`extensions-tab-${value}`}
                hidden={tab !== value}
                data-testid={`extensions-panel-${value}`}
              >
                {extensions.length === 0 ? (
                  <p
                    className="ttyd-settings__hint"
                    data-testid={`extensions-empty-${value}`}
                  >
                    No installed extension resolves to the {kind} kind.
                  </p>
                ) : (
                  <ul className="ttyd-settings__list">
                    {extensions.map((description) => (
                      <ExtensionRow
                        key={extensionDisplay(description, roots()).id}
                        description={description}
                        kind={kind}
                      />
                    ))}
                  </ul>
                )}
              </div>
            );
          })}

          {partition.unhosted.length > 0 ? (
            <div data-testid="extensions-unhosted">
              <h4 className="ttyd-settings__section-label">Not hosted</h4>
              <p className="ttyd-settings__hint">
                Installed, but no kind can load them, so no host was initialized
                with them.
              </p>
              <ul className="ttyd-settings__list">
                {partition.unhosted.map(({ description, reason }) => (
                  <ExtensionRow
                    key={extensionDisplay(description, roots()).id}
                    description={description}
                    reason={reason}
                  />
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}
