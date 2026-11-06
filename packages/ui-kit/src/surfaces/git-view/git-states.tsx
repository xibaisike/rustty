// derived from: openchamber/packages/ui/src/components/views/git/GitEmptyState.tsx @ 2b94db847
// The three states a repository surface shows when it has no changes to show:
// no repository at all, a working tree that is clean, and discovery that
// failed. Each is one `EmptyState` with a single recovery action, and none of
// them render change rows.
import * as React from "react";

import { Button } from "../../components/button";
import { useUiKitStrings } from "../../i18n";
import { EmptyState } from "../empty-state";

/** The copy belongs to the string group, so callers style but never retitle. */
type StateProps = Omit<React.ComponentProps<typeof EmptyState>, "title" | "description" | "icon">;

export interface GitNoRepositoryStateProps extends StateProps {
  /** Initialize a repository here. Without it the state offers no action. */
  onInitialize?: () => void;
}

export function GitNoRepositoryState({ onInitialize, ...props }: GitNoRepositoryStateProps) {
  const strings = useUiKitStrings().gitView;
  return (
    <EmptyState
      icon="git-branch"
      title={strings.noRepositoryTitle}
      description={strings.noRepositoryDescription}
      action={
        onInitialize ? (
          <Button size="xs" variant="outline" onClick={onInitialize}>
            {strings.noRepositoryAction}
          </Button>
        ) : undefined
      }
      {...props}
    />
  );
}

export interface GitDiscoveryErrorStateProps extends StateProps {
  /** Re-run discovery. Without it the state explains itself and stops. */
  onRetry?: () => void;
  /** Overrides the sentence; the caller's message wins when it has one. */
  message?: string;
}

export function GitDiscoveryErrorState({ onRetry, message, ...props }: GitDiscoveryErrorStateProps) {
  const strings = useUiKitStrings().gitView;
  return (
    <EmptyState
      icon="error-warning"
      title={strings.errorTitle}
      description={message ?? strings.errorDescription}
      action={
        onRetry ? (
          <Button size="xs" variant="outline" onClick={onRetry}>
            {strings.retryAction}
          </Button>
        ) : undefined
      }
      {...props}
    />
  );
}

export interface GitCleanStateProps extends StateProps {}

export function GitCleanState(props: GitCleanStateProps) {
  const strings = useUiKitStrings().gitView;
  return <EmptyState icon="check" title={strings.noChangesTitle} description={strings.noChangesDescription} {...props} />;
}
