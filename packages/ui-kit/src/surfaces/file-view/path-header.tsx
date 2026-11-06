// derived from: openchamber/packages/ui/src/components/views/FilesView.tsx @ 2b94db847
// The located path above the file surface. Upstream paints a breadcrumb and
// disambiguates same-named leaves with `getDisambiguatingFolders`; the kit
// reproduces that anatomy and takes the candidate paths as a prop, because
// which locations are in play is the caller's business.
import * as React from "react";

import { useUiKitStrings } from "../../i18n";
import { getDisambiguatingFolders, normalizeFilePath, splitPathIntoCrumbs } from "../../lib/path-utils";
import { cn } from "../../lib/utils";

export interface FilePathHeaderProps extends Omit<React.ComponentProps<"nav">, "children"> {
  /** The located path, workspace-relative. Empty or `/` reads as the root. */
  path: string;
  /** Overrides the `fileView.root` label for the first crumb. */
  rootLabel?: string;
  /** Other locations this one is told apart from (open files, sibling roots). */
  candidates?: readonly string[];
  /** Crumbs become buttons when the caller can navigate them. */
  onNavigate?: (path: string) => void;
}

/**
 * Root crumb, then one crumb per directory segment, with the shortest run of
 * folders that separates this path from its candidates after the last one.
 */
export function FilePathHeader({
  path,
  rootLabel,
  candidates,
  onNavigate,
  className,
  ...props
}: FilePathHeaderProps) {
  const strings = useUiKitStrings().fileView;
  const crumbs = React.useMemo(() => splitPathIntoCrumbs(path), [path]);

  const suffix = React.useMemo(() => {
    const all = [path, ...(candidates ?? [])].filter(Boolean);
    if (all.length < 2) return undefined;
    return getDisambiguatingFolders(all).get(path);
  }, [path, candidates]);

  const CrumbElement = onNavigate ? "button" : "span";

  return (
    <nav
      data-slot="file-path-header"
      aria-label={strings.treeLabel}
      className={cn("flex min-w-0 items-center gap-1 typography-ui-label text-muted-foreground", className)}
      {...props}
    >
      <CrumbElement
        data-slot="file-path-header-crumb"
        data-root={crumbs.length === 0 || undefined}
        {...(onNavigate ? { type: "button" as const, onClick: () => onNavigate("") } : {})}
        className={cn(
          "min-w-0 max-w-40 shrink truncate rounded-sm text-start",
          onNavigate ? "text-foreground hover:underline" : "text-muted-foreground",
        )}
      >
        {rootLabel ?? strings.root}
      </CrumbElement>

      {crumbs.map((crumb, index) => (
        <React.Fragment key={crumb.path}>
          <span aria-hidden="true" data-slot="file-path-header-separator" className="shrink-0 opacity-60">
            /
          </span>
          <CrumbElement
            data-slot="file-path-header-crumb"
            {...(onNavigate
              ? { type: "button" as const, onClick: () => onNavigate(crumb.path) }
              : {})}
            className={cn(
              "min-w-0 max-w-40 shrink truncate rounded-sm text-start",
              onNavigate ? "text-foreground hover:underline" : "text-muted-foreground",
              index === crumbs.length - 1 && "font-medium text-foreground",
            )}
          >
            {crumb.name}
          </CrumbElement>
        </React.Fragment>
      ))}

      {suffix ? (
        <span
          data-slot="file-path-header-disambiguation"
          className="min-w-0 shrink truncate typography-meta"
          title={normalizeFilePath(path)}
        >
          {suffix}
        </span>
      ) : null}
    </nav>
  );
}
