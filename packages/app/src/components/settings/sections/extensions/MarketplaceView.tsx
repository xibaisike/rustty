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
      className="ttyd-settings__item"
      data-testid={`marketplace-row-${entry.id}`}
    >
      {entry.iconPath === null ? null : (
        <img
          className="ttyd-settings__item-icon"
          src={galleryIconUrl(entry.iconPath)}
          alt=""
          data-testid={`marketplace-icon-${entry.id}`}
        />
      )}
      <div className="ttyd-settings__item-main">
        <span className="ttyd-settings__item-title">
          {entry.displayName ?? entry.id}
        </span>
        <span className="ttyd-settings__item-meta">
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
          <span
            className="ttyd-settings__error"
            role="alert"
            data-testid={`marketplace-error-${entry.id}`}
          >
            {failure}
          </span>
        )}
      </div>
      <div className="ttyd-settings__actions">
        {action === null ? (
          <span
            className="ttyd-settings__hint"
            data-testid={`marketplace-progress-${entry.id}`}
          >
            {pending === "remove" ? "Removing…" : "Installing…"}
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
 * Settings → Extensions → Marketplace: what the configured registry lists,
 * with one action per row. A row says whether ttyx can run what it offers
 * before anything is downloaded, and the filter keeps the extensions the app
 * would host — an unknown row stays visible, because an unreadable manifest is
 * not a reason to hide an extension.
 *
 * Installed state comes from the hosts' own scan, so a row offers removal for
 * what is installed and an update when the registry holds another version. A
 * mutation that resolves re-bootstraps the hosts from a fresh scan; one that
 * fails leaves the running sessions alone and reports on the row.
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
    <div data-testid="marketplace">
      <form
        className="ttyd-settings__actions"
        onSubmit={(event) => {
          event.preventDefault();
          void load(query, 0);
        }}
      >
        <input
          className="ttyd-settings__input"
          aria-label="Search the gallery"
          data-testid="marketplace-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button type="submit" className="ttyd-settings__button">
          Search
        </button>
      </form>

      <label className="ttyd-settings__hint">
        <input
          type="checkbox"
          data-testid="marketplace-filter"
          checked={onlyRunnable}
          onChange={(event) => setOnlyRunnable(event.target.checked)}
        />{" "}
        Only what runs in ttyx
      </label>

      {hosted === false ? (
        <p className="ttyd-settings__hint" data-testid="marketplace-not-hosted">
          The browser extension host is off on this server, so an installed
          extension is listed but not hosted.
        </p>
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
          <p className="ttyd-settings__hint">
            No result on this page can run in ttyx.
          </p>
          <div className="ttyd-settings__actions">
            <button
              type="button"
              className="ttyd-settings__button"
              onClick={() => setOnlyRunnable(false)}
            >
              Show every result
            </button>
          </div>
        </div>
      ) : visible.length === 0 ? (
        <p className="ttyd-settings__hint" data-testid="marketplace-empty">
          The registry lists nothing for this search.
        </p>
      ) : (
        <ul className="ttyd-settings__list">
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
        <div className="ttyd-settings__actions">
          <button
            type="button"
            className="ttyd-settings__button"
            disabled={offset === 0}
            onClick={() => void load(query, Math.max(0, offset - PAGE_SIZE))}
          >
            Previous
          </button>
          <span className="ttyd-settings__hint" data-testid="marketplace-range">
            {offset + 1}–{Math.min(offset + rows.length, page.totalSize)} of{" "}
            {page.totalSize}
          </span>
          <button
            type="button"
            className="ttyd-settings__button"
            disabled={offset + PAGE_SIZE >= page.totalSize}
            onClick={() => void load(query, offset + PAGE_SIZE)}
          >
            Next
          </button>
        </div>
      ) : null}
    </div>
  );
}
