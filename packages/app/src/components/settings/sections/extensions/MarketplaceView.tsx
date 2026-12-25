import { Button, Checkbox, Icon, Input } from "@ttyx/ui-kit";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";

import { appExtensionHosts } from "../../../../extensionHost/appHosts";
import {
  extensionHostBuiltinRoot,
  extensionHostExtensionsRoot,
  loadExtensionHostFlag,
} from "../../../../extensionHost/hostSessions";
import {
  fetchGallerySearch,
  type GalleryEntry,
  type GalleryPage,
  galleryIconUrl,
  installExtension,
  uninstallExtension,
} from "../../../../utils/vscodeGalleryApi";
import {
  EmptyState,
  ErrorBanner,
  StatusPill,
} from "../../../common/primitives";
import { type ExtensionRoots, extensionDisplay } from "./extensionDisplay";

/** What the hosts know, as this view reads it. */
type HostsState = ReturnType<ReturnType<typeof appExtensionHosts>["state"]>;

const PAGE_SIZE = 25;

type Mutation = "install" | "remove";

/** The roots the resource route serves extension files from. */
const roots = (): ExtensionRoots => ({
  extensionsRoot: extensionHostExtensionsRoot(),
  builtinRoot: extensionHostBuiltinRoot(),
});

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * What a row can say about running the extension, read from its manifest:
 * whether ttyx's host would run it, and whether its engine range covers the
 * runtime. An unreadable manifest leaves both unknown rather than guessed.
 */
function factsText(entry: GalleryEntry): string {
  const runs =
    entry.runnable === true
      ? "Runs in ttyx"
      : entry.runnable === false
        ? "Does not run in ttyx"
        : "Whether it runs in ttyx is unknown";
  if (entry.compatible === false)
    return `${runs} · not compatible with this runtime`;
  if (entry.compatible === null) return `${runs} · compatibility unknown`;
  return runs;
}

/** The installed extensions the hosts' own scan reported, by identifier. */
function installedVersions(
  partition: HostsState["partition"],
): Map<string, string> {
  const versions = new Map<string, string>();
  if (partition === null) return versions;
  const descriptions = [
    ...partition.worker,
    ...partition.node,
    ...partition.unhosted.map((entry) => entry.description),
  ];
  for (const description of descriptions) {
    const display = extensionDisplay(description, roots());
    if (display.id !== "") versions.set(display.id, display.version);
  }
  return versions;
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
        <span
          className="ttyd-settings__item-meta"
          data-testid={`marketplace-facts-${entry.id}`}
        >
          {factsText(entry)}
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

/**
 * Settings → Extensions → Marketplace: VS Code-native live search bar,
 * runnable filter chip toggle, card rows with install/update/remove, and
 * sticky pagination footer. Preserves all existing test IDs and contracts.
 */
export function MarketplaceView() {
  const hosts = appExtensionHosts();
  const state = useSyncExternalStore(hosts.subscribe, hosts.state, hosts.state);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<GalleryPage | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">(
    "loading",
  );
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [onlyRunnable, setOnlyRunnable] = useState(true);
  const [pending, setPending] = useState<Record<string, Mutation>>({});
  const [failures, setFailures] = useState<Record<string, string>>({});
  const [hosted, setHosted] = useState<boolean | null>(null);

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

  useEffect(() => {
    void loadExtensionHostFlag().then(setHosted);
  }, []);

  const installed = useMemo(
    () => installedVersions(state.partition),
    [state.partition],
  );

  const mutate = useCallback(
    async (entry: GalleryEntry, mutation: Mutation) => {
      setPending((current) => ({ ...current, [entry.id]: mutation }));
      setFailures((current) => {
        const next = { ...current };
        delete next[entry.id];
        return next;
      });
      try {
        const answered =
          mutation === "remove"
            ? await uninstallExtension(entry.id)
            : await installExtension(entry.id, entry.version ?? undefined);
        const failed = answered.results.find((result) => !result.ok);
        if (failed !== undefined) {
          setFailures((current) => ({
            ...current,
            [entry.id]: failed.error ?? "the extension could not be changed",
          }));
          return;
        }
        // What the hosts run describes the installed set after the mutation.
        await hosts.rebootstrap();
      } catch (error) {
        setFailures((current) => ({ ...current, [entry.id]: reasonOf(error) }));
      } finally {
        setPending((current) => {
          const next = { ...current };
          delete next[entry.id];
          return next;
        });
      }
    },
    [hosts],
  );

  const rows = page?.extensions ?? [];
  const visible = rows.filter(
    (entry) => !onlyRunnable || entry.runnable !== false,
  );
  const nothingRunnable =
    onlyRunnable && rows.length > 0 && visible.length === 0;
  const offset = page?.offset ?? 0;

  return (
    <div className="proto-marketplace" data-testid="marketplace">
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

        <label className="proto-marketplace__filter-chip">
          <Checkbox
            checked={onlyRunnable}
            onChange={setOnlyRunnable}
            ariaLabel="Only what runs in ttyx"
            iconClassName="size-3"
          />
          <span data-testid="marketplace-filter-toggle">
            Only what runs in ttyx
          </span>
          <input
            type="checkbox"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="marketplace-filter"
            checked={onlyRunnable}
            onChange={(event) => setOnlyRunnable(event.target.checked)}
          />
        </label>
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
      ) : nothingRunnable ? (
        <div data-testid="marketplace-none-runnable">
          <EmptyState
            title="No result on this page can run in ttyx."
            detail="Turn off the runnable filter to view every registry result."
            action={
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setOnlyRunnable(false)}
              >
                Show every result
              </Button>
            }
          />
        </div>
      ) : visible.length === 0 ? (
        <div data-testid="marketplace-empty">
          <EmptyState
            title="No extensions found"
            detail="The registry lists nothing for this search."
          />
        </div>
      ) : (
        <ul className="ttyd-settings__list proto-ext__list proto-marketplace__list">
          {visible.map((entry) => (
            <MarketplaceRow
              key={entry.id}
              entry={entry}
              installedVersion={installed.get(entry.id)}
              pending={pending[entry.id]}
              failure={failures[entry.id]}
              onMutate={(target, mutation) => void mutate(target, mutation)}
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
    </div>
  );
}
