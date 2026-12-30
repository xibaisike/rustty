import { Button, Icon, Input, Switch, Tab, Tabs } from "@ttyx/ui-kit";
import {
  EmptyState,
  ErrorBanner,
  SectionHead,
  StatusPill,
} from "../../../common/primitives";
import "./extensions.scss";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { openFile } from "../../../../dock/fileActions";
import { appExtensionHosts } from "../../../../extensionHost/appHosts";
import {
  extensionHostBuiltinRoot,
  extensionHostExtensionsRoot,
  refreshExtensionHostFlag,
} from "../../../../extensionHost/hostSessions";
import {
  fetchVscodeStatus,
  setBrowserExtensionHost,
} from "../../../../utils/vscodeApi";
import { uninstallExtension } from "../../../../utils/vscodeGalleryApi";
import {
  configureVscodeUserSettings,
  notifyVscodeUserSettingsChanged,
  VSCODE_USER_SETTINGS_PATH,
} from "../../../../utils/vscodeUserSettings";
import { contributedConfiguration } from "./extensionConfiguration";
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

type RowMutation = "configure" | "uninstall";

/** The roots the resource route serves extension files from. */
const roots = (): ExtensionRoots => ({
  extensionsRoot: extensionHostExtensionsRoot(),
  builtinRoot: extensionHostBuiltinRoot(),
});

function ExtensionRow({
  description,
  kind,
  reason,
  pending,
  failure,
  onConfigure,
  onUninstall,
}: {
  description: unknown;
  kind?: string;
  reason?: string;
  pending: RowMutation | null;
  failure?: string;
  onConfigure: (id: string) => void;
  onUninstall: (id: string) => void;
}) {
  const display = extensionDisplay(description, roots());
  return (
    <li
      className="ttyd-settings__item proto-ext__row"
      data-testid={`extension-row-${display.id}`}
    >
      <div className="proto-ext__icon-box">
        {display.iconUrl === null ? (
          <Icon
            name="braces"
            className="size-4 text-muted-foreground"
            aria-hidden="true"
          />
        ) : (
          <img
            className="ttyd-settings__item-icon"
            src={display.iconUrl}
            alt=""
            data-testid={`extension-icon-${display.id}`}
          />
        )}
      </div>
      <div className="ttyd-settings__item-main">
        <div className="proto-ext__title-line">
          <span className="ttyd-settings__item-title">{display.name}</span>
          {kind !== undefined ? (
            <span className="proto-ext__kind-chip">{kind}</span>
          ) : (
            <span className="proto-ext__kind-chip proto-ext__kind-chip--muted">
              unhosted
            </span>
          )}
        </div>
        <span className="ttyd-settings__item-meta font-mono">
          {display.publisher} · {display.version}
          {kind === undefined ? "" : ` · ${kind}`}
        </span>
        {reason === undefined ? null : (
          <span className="ttyd-settings__item-meta">{reason}</span>
        )}
        {failure === undefined ? null : (
          <span role="alert" data-testid={`extension-error-${display.id}`}>
            <ErrorBanner message={failure} />
          </span>
        )}
      </div>
      <div className="ttyd-settings__actions proto-ext__row-actions">
        {pending !== null ? (
          <span data-testid={`extension-progress-${display.id}`}>
            <StatusPill
              tone="starting"
              label={pending === "configure" ? "Configuring…" : "Uninstalling…"}
            />
          </span>
        ) : (
          <>
            {display.detailUrl === null ? null : (
              <a
                className="ttyd-settings__button"
                href={display.detailUrl}
                target="_blank"
                rel="noreferrer noopener"
                data-testid={`extension-detail-${display.id}`}
              >
                Detail
              </a>
            )}
            <button
              type="button"
              className="ttyd-settings__button"
              data-testid={`extension-configure-${display.id}`}
              onClick={() => onConfigure(display.id)}
            >
              Configure
            </button>
            <button
              type="button"
              className="ttyd-settings__button ttyd-settings__button--destructive"
              data-testid={`extension-uninstall-${display.id}`}
              onClick={() => onUninstall(display.id)}
            >
              Uninstall
            </button>
          </>
        )}
      </div>
    </li>
  );
}

/**
 * The server's `--browser-extension-host` opt-in, as a switch. The server
 * stores the choice and restarts a running VS Code server, so the hosts are
 * bootstrapped again — or ended — once the change is answered.
 */
function BrowserHostRow({
  hosts,
}: {
  hosts: ReturnType<typeof appExtensionHosts>;
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchVscodeStatus()
      .then((status) => {
        if (!cancelled) setEnabled(status.browserExtensionHost === true);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setFailure(error instanceof Error ? error.message : String(error));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const change = useCallback(
    async (next: boolean) => {
      setPending(true);
      setFailure(null);
      try {
        const status = await setBrowserExtensionHost(next);
        setEnabled(status.browserExtensionHost === true);
        await refreshExtensionHostFlag();
        if (next) await hosts.rebootstrap();
        else hosts.end("the browser extension host was turned off");
      } catch (error) {
        setFailure(error instanceof Error ? error.message : String(error));
      } finally {
        setPending(false);
      }
    },
    [hosts],
  );

  return (
    <div className="ttyd-settings__item" data-testid="browser-extension-host">
      <div className="ttyd-settings__item-main">
        <span className="ttyd-settings__item-title">启用Browser插件</span>
        <span className="ttyd-settings__item-meta">
          在 ttyx 自己的浏览器扩展宿主中运行扩展（--browser-extension-host）。
          切换后 VS Code 服务会重启，已连接的扩展会话会结束。
        </span>
        {failure === null ? null : (
          <span role="alert" data-testid="browser-extension-host-error">
            <ErrorBanner message={failure} />
          </span>
        )}
      </div>
      <Switch
        checked={enabled === true}
        disabled={enabled === null || pending}
        loading={pending}
        onCheckedChange={(next) => void change(next)}
        aria-label="启用Browser插件"
        data-testid="browser-extension-host-toggle"
      />
    </div>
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
      <header className="proto-ext__header">
        <SectionHead title="Extensions" />
        <p className="ttyd-settings__hint">
          Installed on this ttyx server, listed by the kind that hosts them. The
          marketplace installs and removes extensions from the registry this
          server is configured with.
        </p>
      </header>

      <BrowserHostRow hosts={hosts} />

      <div className="proto-ext__segmented">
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
      </div>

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
  const [pending, setPending] = useState<Record<string, RowMutation>>({});
  const [failures, setFailures] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");

  const uninstall = useCallback(
    async (id: string) => {
      setPending((current) => ({ ...current, [id]: "uninstall" }));
      setFailures((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      try {
        const answered = await uninstallExtension(id);
        const failed = answered.results.find((result) => !result.ok);
        if (failed !== undefined) {
          setFailures((current) => ({
            ...current,
            [id]: failed.error ?? "the extension could not be uninstalled",
          }));
          return;
        }
        await hosts.rebootstrap();
      } catch (error) {
        setFailures((current) => ({
          ...current,
          [id]: error instanceof Error ? error.message : String(error),
        }));
      } finally {
        setPending((current) => {
          const next = { ...current };
          delete next[id];
          return next;
        });
      }
    },
    [hosts],
  );

  const configure = useCallback(async (id: string, description: unknown) => {
    setPending((current) => ({ ...current, [id]: "configure" }));
    setFailures((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    try {
      const settings = contributedConfiguration(description);
      if (Object.keys(settings).length > 0) {
        await configureVscodeUserSettings(settings);
        notifyVscodeUserSettingsChanged();
      }
      openFile(VSCODE_USER_SETTINGS_PATH);
    } catch (error) {
      setFailures((current) => ({
        ...current,
        [id]: error instanceof Error ? error.message : String(error),
      }));
    } finally {
      setPending((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    }
  }, []);

  const normalizedQuery = query.trim().toLowerCase();
  const matchesQuery = (description: unknown, extra?: string) => {
    if (!normalizedQuery) return true;
    const display = extensionDisplay(description, roots());
    return (
      display.name.toLowerCase().includes(normalizedQuery) ||
      display.id.toLowerCase().includes(normalizedQuery) ||
      display.publisher.toLowerCase().includes(normalizedQuery) ||
      (extra ?? "").toLowerCase().includes(normalizedQuery)
    );
  };
  const filteredWorker = partition
    ? partition.worker.filter((d) => matchesQuery(d))
    : [];
  const filteredNode = partition
    ? partition.node.filter((d) => matchesQuery(d))
    : [];
  const filteredUnhosted = partition
    ? partition.unhosted.filter((u) => matchesQuery(u.description, u.reason))
    : [];

  const rowProps = (id: string, description: unknown) => ({
    pending: pending[id] ?? null,
    failure: failures[id],
    onConfigure: (target: string) => void configure(target, description),
    onUninstall: (target: string) => void uninstall(target),
  });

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
        <div className="proto-ext__installed">
          <div className="proto-ext__toolbar">
            <div className="proto-ext__kind-chips">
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
              <span className="proto-ext__counts" aria-hidden="true">
                <span className="proto-ext__count-pill">
                  Browser {filteredWorker.length}
                </span>
                <span className="proto-ext__count-pill">
                  Node {filteredNode.length}
                </span>
              </span>
            </div>
            <div className="proto-ext__search">
              <Icon
                name="search"
                className="proto-ext__search-icon size-3.5"
                aria-hidden="true"
              />
              <Input
                inputSize="compact"
                className="proto-ext__search-input"
                placeholder="Filter installed…"
                aria-label="Filter installed extensions"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query ? (
                <Button
                  size="icon"
                  variant="ghost"
                  className="proto-ext__search-clear size-5"
                  aria-label="Clear installed filter"
                  onClick={() => setQuery("")}
                >
                  <Icon name="close" className="size-3" />
                </Button>
              ) : null}
            </div>
          </div>

          {KIND_TABS.map(({ value, kind }) => {
            const extensions =
              value === "worker" ? filteredWorker : filteredNode;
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
                  query.trim() ? (
                    <EmptyState
                      title="No matching extensions"
                      detail={`Nothing in ${kind} matches "${query.trim()}".`}
                      testId={`extensions-empty-${value}`}
                      action={
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() => setQuery("")}
                        >
                          Clear filter
                        </Button>
                      }
                    />
                  ) : (
                    <p
                      className="ttyd-settings__hint"
                      data-testid={`extensions-empty-${value}`}
                    >
                      No installed extension resolves to the {kind} kind.
                    </p>
                  )
                ) : (
                  <ul className="ttyd-settings__list">
                    {extensions.map((description) => {
                      const id = extensionDisplay(description, roots()).id;
                      return (
                        <ExtensionRow
                          key={id}
                          description={description}
                          kind={kind}
                          {...rowProps(id, description)}
                        />
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}

          {filteredUnhosted.length > 0 ? (
            <div
              data-testid="extensions-unhosted"
              className="proto-ext__unhosted"
            >
              <SectionHead title="Not hosted" count={filteredUnhosted.length} />
              <p className="ttyd-settings__hint">
                Installed, but no kind can load them, so no host was initialized
                with them.
              </p>
              <ul className="ttyd-settings__list">
                {filteredUnhosted.map(({ description, reason }) => {
                  const id = extensionDisplay(description, roots()).id;
                  return (
                    <ExtensionRow
                      key={id}
                      description={description}
                      reason={reason}
                      {...rowProps(id, description)}
                    />
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </>
  );
}
