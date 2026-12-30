/**
 * Settings → Extensions → Marketplace → 兼容插件: the extensions
 * `packages/vscode/extension.json` lists, each installable and removable by
 * identifier. The installed state is the hosts' own scan, so a row offers the
 * action that matches what is installed rather than what the catalog declares.
 */
import { Icon } from "@ttyx/ui-kit";
import { useSyncExternalStore } from "react";

import { appExtensionHosts } from "../../../../extensionHost/appHosts";
import { ErrorBanner, StatusPill } from "../../../common/primitives";
import {
  type CompatibleExtension,
  compatibleExtensions,
} from "./compatibleCatalog";
import { installedVersions } from "./installedVersions";
import { type Mutation, useExtensionMutation } from "./useExtensionMutation";

function CompatibleRow({
  extension,
  installedVersion,
  pending,
  failure,
  onMutate,
}: {
  extension: CompatibleExtension;
  installedVersion: string | undefined;
  pending: Mutation | undefined;
  failure: string | undefined;
  onMutate: (id: string, mutation: Mutation) => void;
}) {
  return (
    <li
      className="ttyd-settings__item proto-ext__row"
      data-testid={`compatible-row-${extension.id}`}
    >
      <div className="proto-ext__icon-box">
        <Icon
          name="braces"
          className="size-4 text-muted-foreground"
          aria-hidden="true"
        />
      </div>
      <div className="ttyd-settings__item-main">
        <div className="proto-ext__title-line">
          <span className="ttyd-settings__item-title">{extension.name}</span>
          <span className="proto-ext__kind-chip">{extension.kind}</span>
          {installedVersion === undefined ? null : (
            <span
              className="proto-ext__kind-chip"
              data-testid={`compatible-installed-${extension.id}`}
            >
              v{installedVersion}
            </span>
          )}
        </div>
        <span className="ttyd-settings__item-meta font-mono">
          {extension.publisher} · {extension.version}
        </span>
        {failure === undefined ? null : (
          <span role="alert" data-testid={`compatible-error-${extension.id}`}>
            <ErrorBanner message={failure} />
          </span>
        )}
      </div>
      <div className="ttyd-settings__actions proto-ext__row-actions">
        {pending !== undefined ? (
          <span data-testid={`compatible-progress-${extension.id}`}>
            <StatusPill
              tone="starting"
              label={pending === "remove" ? "Removing…" : "Installing…"}
            />
          </span>
        ) : (
          <button
            type="button"
            className={
              installedVersion === undefined
                ? "ttyd-settings__button"
                : "ttyd-settings__button ttyd-settings__button--destructive"
            }
            data-testid={`compatible-action-${extension.id}`}
            onClick={() =>
              onMutate(
                extension.id,
                installedVersion === undefined ? "install" : "remove",
              )
            }
          >
            {installedVersion === undefined ? "Install" : "Remove"}
          </button>
        )}
      </div>
    </li>
  );
}

export function CompatibleView() {
  const hosts = appExtensionHosts();
  const state = useSyncExternalStore(hosts.subscribe, hosts.state, hosts.state);
  const installed = installedVersions(state.partition);
  const { pending, failures, mutate } = useExtensionMutation(hosts);

  if (compatibleExtensions.length === 0) {
    return (
      <p className="ttyd-settings__hint" data-testid="compatible-empty">
        The catalog lists no extension.
      </p>
    );
  }

  return (
    <ul
      className="ttyd-settings__list proto-ext__list"
      data-testid="compatible-list"
    >
      {compatibleExtensions.map((extension) => (
        <CompatibleRow
          key={extension.id}
          extension={extension}
          installedVersion={installed.get(extension.id)}
          pending={pending[extension.id]}
          failure={failures[extension.id]}
          onMutate={(id, mutation) => void mutate(id, undefined, mutation)}
        />
      ))}
    </ul>
  );
}
