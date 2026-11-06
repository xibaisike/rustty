// Surface exemplar (change add-ui-kit, task 5.3): what a panel shows when it
// has nothing to show — quiet chrome, one icon, a label, a sentence, an action.
// Change add-empty-state-placeholder: the same surface doubles as the empty
// table/results placeholder. Pass `state` to render one of two modes — `idle`
// before any query has run, or `empty` after a query returns nothing — which
// supply default localized copy and a glyph when the caller leaves them out.
import type * as React from "react";
import { useUiKitStrings } from "../i18n";
import { Icon } from "../icon/Icon";
import type { IconName } from "../icon/icons";
import { cn } from "../lib/utils";

/** The two placeholder modes an empty table or results region can show. */
export type EmptyStateState = "idle" | "empty";

/** Default sprite glyph for each placeholder mode. */
const MODE_ICONS: Record<EmptyStateState, IconName> = {
  idle: "search",
  empty: "file-list-3",
};

interface EmptyStateBaseProps
  extends Omit<React.ComponentProps<"div">, "title"> {
  /** Sprite glyph for the mark. */
  icon?: IconName;
  description?: React.ReactNode;
  /** Usually a `Button`; rendered under the sentence. */
  action?: React.ReactNode;
}

/** Without a `state`, `title` stays required and nothing is implicit. With a
 * `state`, `title`, `description`, and `icon` are optional and fall back to the
 * mode's kit-localized defaults, each still overridable per prop. */
export type EmptyStateProps =
  | (EmptyStateBaseProps & { state?: undefined; title: React.ReactNode })
  | (EmptyStateBaseProps & { state: EmptyStateState; title?: React.ReactNode });

export function EmptyState({
  state,
  icon,
  title,
  description,
  action,
  className,
  children,
  ...props
}: EmptyStateProps) {
  const strings = useUiKitStrings().emptyState;
  const resolvedIcon = icon ?? (state ? MODE_ICONS[state] : undefined);
  const resolvedTitle =
    title ??
    (state === "idle"
      ? strings.idleTitle
      : state === "empty"
        ? strings.emptyTitle
        : undefined);
  const resolvedDescription =
    description ??
    (state === "idle"
      ? strings.idleDescription
      : state === "empty"
        ? strings.emptyDescription
        : undefined);

  return (
    <div
      data-slot="empty-state"
      data-state={state}
      role="status"
      className={cn(
        "flex flex-col items-center justify-center gap-2 px-6 py-10 text-center",
        className,
      )}
      {...props}
    >
      {resolvedIcon ? (
        <span
          data-slot="empty-state-icon"
          className="inline-flex items-center justify-center text-muted-foreground"
        >
          <Icon name={resolvedIcon} className="size-6" />
        </span>
      ) : null}

      <p
        data-slot="empty-state-title"
        className="typography-ui-label font-medium text-foreground"
      >
        {resolvedTitle}
      </p>

      {resolvedDescription ? (
        <p
          data-slot="empty-state-description"
          className="max-w-sm typography-meta text-muted-foreground"
        >
          {resolvedDescription}
        </p>
      ) : null}

      {action ? (
        <div
          data-slot="empty-state-action"
          className="mt-1 flex items-center gap-2"
        >
          {action}
        </div>
      ) : null}

      {children}
    </div>
  );
}
