import { Button, Icon, Input, Tab, Tabs } from "@ttyx/ui-kit";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";

import { appExtensionHosts } from "../../../../extensionHost/appHosts";
import { loadExtensionHostFlag } from "../../../../extensionHost/hostSessions";
import {
  fetchGallerySearch,
  type GalleryEntry,
  type GalleryPage,
  galleryIconUrl,
} from "../../../../utils/vscodeGalleryApi";
import {
  EmptyState,
  ErrorBanner,
  StatusPill,
} from "../../../common/primitives";
import { CompatibleView } from "./CompatibleView";
import { installedVersions } from "./installedVersions";
import { type Mutation, useExtensionMutation } from "./useExtensionMutation";

const PAGE_SIZE = 25;

/** What the marketplace lists: the registry's own rows, and the catalog. */
const TABS = [
  { value: "registry", label: "全部" },
  { value: "compatible", label: "兼容插件" },
] as const;

type MarketplaceTab = (typeof TABS)[number]["value"];

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function MarketplaceRow({
  entry,
  installedVersion,
  pending,
  failure,
  onMutate,
}: {
  entry: GalleryEntry;
  installedVersion: string | undefined;
  pending: Mutation | undefined;
  failure: string | undefined;
  onMutate: (entry: GalleryEntry, mutation: Mutation) => void;
}) {
  const action =
    pending !== undefined
      ? null
      : installedVersion === undefined
        ? "install"
        : installedVersion !== entry.version
          ? "update"
          : "remove";
  return (
    <li
      className="ttyd-settings__item proto-ext__row"
      data-testid={`marketplace-row-${entry.id}`}
    >
      <div className="proto-ext__icon-box">
        {entry.iconPath === null ? (
          <Icon
            name="download-2"
            className="size-4 text-muted-foreground"
            aria-hidden="true"
          />
        ) : (
          <img
            className="ttyd-settings__item-icon"
            src={galleryIconUrl(entry.iconPath)}
            alt=""
            data-testid={`marketplace-icon-${entry.id}`}
          />
        )}
      </div>
      <div className="ttyd-settings__item-main">
        <div className="proto-ext__title-line">
          <span className="ttyd-settings__item-title">
            {entry.displayName ?? entry.id}
          </span>
          {installedVersion !== undefined ? (
            <span className="proto-ext__kind-chip">v{installedVersion}</span>
          ) : null}
        </div>
        <span className="ttyd-settings__item-meta font-mono">
          {entry.publisherDisplayName ?? entry.publisher}
          {entry.verified ? " · verified" : ""} ·{" "}
          {entry.version ?? "unknown version"}
        </span>
        {failure === undefined ? null : (
          <span role="alert" data-testid={`marketplace-error-${entry.id}`}>
            <ErrorBanner message={failure} />
          </span>
        )}
      </div>
      <div className="ttyd-settings__actions proto-ext__row-actions">
        {action === null ? (
          <span data-testid={`marketplace-progress-${entry.id}`}>
            <StatusPill
              tone="starting"
              label={pending === "remove" ? "Removing…" : "Installing…"}
            />
          </span>
        ) : (
          <button
            type="button"
            className={
              action === "remove"
                ? "ttyd-settings__button ttyd-settings__button--destructive"
                : "ttyd-settings__button"
            }
            data-testid={`marketplace-action-${entry.id}`}
            onClick={() =>
              onMutate(entry, action === "remove" ? "remove" : "install")
            }
          >
            {action === "install"
              ? "Install"
              : action === "update"
                ? `Update to ${entry.version}`
                : "Remove"}
          </button>
        )}
      </div>
    </li>
  );
}

/** The registry's own rows: live search, install/update/remove, pagination. */
function RegistryView() {
  const hosts = appExtensionHosts();
  const state = useSyncExternalStore(hosts.subscribe, hosts.state, hosts.state);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<GalleryPage | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">(
    "loading",
  );
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const { pending, failures, mutate } = useExtensionMutation(hosts);

  const load = useCallback(async (nextQuery: string, nextOffset: number) => {
    setStatus("loading");
    try {
      const loaded = await fetchGallerySearch(nextQuery, nextOffset, PAGE_SIZE);
      setPage(loaded);
      setUnavailable(null);
      setStatus("ready");
    } catch (error) {
      setPage(null);
      setUnavailable(reasonOf(error));
      setStatus("unavailable");
    }
  }, []);

  useEffect(() => {
    void load("", 0);
  }, [load]);

  const installed = useMemo(
    () => installedVersions(state.partition),
    [state.partition],
  );

  const rows = page?.extensions ?? [];
  const offset = page?.offset ?? 0;

  return (
    <>
      <div className="proto-marketplace__toolbar">
        <form
          className="proto-marketplace__search-form"
          onSubmit={(event) => {
            event.preventDefault();
            void load(query, 0);
          }}
        >
          <div className="proto-ext__search proto-marketplace__search-box">
            <Icon
              name="search"
              className="proto-ext__search-icon size-3.5"
              aria-hidden="true"
            />
            <Input
              className="proto-ext__search-input"
              placeholder="Search Open VSX registry…"
              aria-label="Search the gallery"
              data-testid="marketplace-search"
              value={query}
              onChange={(event) => {
                const next = event.target.value;
                setQuery(next);
              }}
            />
            {query ? (
              <button
                type="button"
                className="proto-ext__search-clear"
                aria-label="Clear gallery search"
                onClick={() => {
                  setQuery("");
                  void load("", 0);
                }}
              >
                <Icon name="close" className="size-3" />
              </button>
            ) : null}
          </div>
          <Button type="submit" size="sm" variant="secondary">
            Search
          </Button>
        </form>
      </div>

      {status === "unavailable" ? (
        <div
          className="ttyd-settings__catalog-unavailable"
          role="note"
          data-testid="marketplace-unavailable"
        >
          <p className="ttyd-settings__hint">
            The gallery could not be loaded, so this is not an empty gallery.
            The installed list is unaffected. ({unavailable})
          </p>
          <div className="ttyd-settings__actions">
            <button
              type="button"
              className="ttyd-settings__button"
              onClick={() => void load(query, offset)}
            >
              Retry
            </button>
          </div>
        </div>
      ) : status === "loading" ? (
        <p className="ttyd-settings__hint" data-testid="marketplace-loading">
          Loading the gallery…
        </p>
      ) : rows.length === 0 ? (
        <div data-testid="marketplace-empty">
          <EmptyState
            title="No extensions found"
            detail="The registry lists nothing for this search."
          />
        </div>
      ) : (
        <ul className="ttyd-settings__list proto-ext__list proto-marketplace__list">
          {rows.map((entry) => (
            <MarketplaceRow
              key={entry.id}
              entry={entry}
              installedVersion={installed.get(entry.id)}
              pending={pending[entry.id]}
              failure={failures[entry.id]}
              onMutate={(target, mutation) =>
                void mutate(target.id, target.version ?? undefined, mutation)
              }
            />
          ))}
        </ul>
      )}

      {status === "ready" && page !== null && page.totalSize > 0 ? (
        <div className="proto-marketplace__pagination">
          <Button
            size="xs"
            variant="secondary"
            disabled={offset === 0}
            onClick={() => void load(query, Math.max(0, offset - PAGE_SIZE))}
          >
            Previous
          </Button>
          <span
            className="ttyd-settings__hint font-mono tabular-nums"
            data-testid="marketplace-range"
          >
            {offset + 1}–{Math.min(offset + rows.length, page.totalSize)} of{" "}
            {page.totalSize}
          </span>
          <Button
            size="xs"
            variant="secondary"
            disabled={offset + PAGE_SIZE >= page.totalSize}
            onClick={() => void load(query, offset + PAGE_SIZE)}
          >
            Next
          </Button>
        </div>
      ) : null}
    </>
  );
}

/**
 * Settings → Extensions → Marketplace: the registry's rows under one tab and
 * the extensions ttyx is known to run under the other.
 */
export function MarketplaceView() {
  const [tab, setTab] = useState<MarketplaceTab>("registry");
  const [hosted, setHosted] = useState<boolean | null>(null);

  useEffect(() => {
    void loadExtensionHostFlag().then(setHosted);
  }, []);

  return (
    <div className="proto-marketplace" data-testid="marketplace">
      <div className="proto-ext__segmented">
        <Tabs
          value={tab}
          onValueChange={(value) =>
            setTab(value === "compatible" ? "compatible" : "registry")
          }
          aria-label="Marketplace views"
        >
          {TABS.map(({ value, label }) => (
            <Tab
              key={value}
              id={`marketplace-tab-${value}`}
              value={value}
              aria-controls={`marketplace-panel-${value}`}
            >
              {label}
            </Tab>
          ))}
        </Tabs>
      </div>

      {hosted === false ? (
        <div
          className="proto-marketplace__banner"
          data-testid="marketplace-not-hosted"
        >
          <StatusPill tone="muted" label="Host off" />
          <span className="ttyd-settings__hint">
            The browser extension host is off on this server, so an installed
            extension is listed but not hosted.
          </span>
        </div>
      ) : null}

      {tab === "compatible" ? (
        <div
          role="tabpanel"
          id="marketplace-panel-compatible"
          aria-labelledby="marketplace-tab-compatible"
          data-testid="marketplace-panel-compatible"
        >
          <CompatibleView />
        </div>
      ) : (
        <div
          role="tabpanel"
          id="marketplace-panel-registry"
          aria-labelledby="marketplace-tab-registry"
          data-testid="marketplace-panel-registry"
        >
          <RegistryView />
        </div>
      )}
    </div>
  );
}
