// derived from: openchamber/packages/ui/src/components/views/git/CommitSection.tsx @ 2b94db847
// The commit box: a message field and one action. Adapted to the kit's seams:
// the caller reports readiness through `CommitState`, so the kit never guesses
// whether a commit would succeed, and a blocked commit explains itself in text
// the button points at.
import * as React from "react";

import { Button } from "../../components/button";
import { Textarea } from "../../components/textarea";
import { useUiKitStrings } from "../../i18n";
import { Icon } from "../../icon/Icon";
import { cn } from "../../lib/utils";
import type { CommitState } from "./types";

export interface GitCommitBoxProps extends Omit<React.ComponentProps<"div">, "onChange" | "onSubmit"> {
  /** The message, owned by the caller. */
  message: string;
  /** Ready, busy, or blocked with a reason. */
  commit: CommitState;
  /** Hides the action row (a read-only surface). */
  showSubmit?: boolean;
  onMessageChange?: (message: string) => void;
  onCommit?: (message: string) => void;
}

/**
 * Ctrl/Cmd+Enter submits when the caller says the commit is ready; nothing
 * else in this box decides.
 */
export function GitCommitBox({
  message,
  commit,
  showSubmit = true,
  onMessageChange,
  onCommit,
  className,
  ...props
}: GitCommitBoxProps) {
  const strings = useUiKitStrings().gitView;
  const reasonId = React.useId();
  const busy = commit.status === "busy";
  const submittable = commit.status === "ready";
  const reason = commit.status === "busy" ? commit.reason : commit.status === "blocked" ? commit.reason : undefined;

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "Enter") return;
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    if (submittable) onCommit?.(message);
  };

  return (
    <div
      data-slot="git-commit-box"
      className={cn("flex shrink-0 flex-col gap-2 border-t p-2", className)}
      {...props}
    >
      <label className="sr-only" htmlFor={`${reasonId}-message`}>
        {strings.commitMessage}
      </label>
      <Textarea
        id={`${reasonId}-message`}
        value={message}
        placeholder={strings.commitPlaceholder}
        rows={3}
        className="min-h-16 resize-none"
        aria-invalid={undefined}
        onKeyDown={handleKeyDown}
        onChange={(event) => onMessageChange?.(event.target.value)}
      />

      <div className="flex items-center gap-2">
        {showSubmit ? (
          <Button
            size="xs"
            variant={submittable ? "default" : "outline"}
            disabled={!submittable}
            aria-disabled={!submittable}
            aria-describedby={reason ? reasonId : undefined}
            onClick={() => onCommit?.(message)}
          >
            {busy ? <Icon name="loader" className="size-3.5 animate-spin motion-reduce:animate-none" /> : null}
            {strings.commit}
          </Button>
        ) : null}

        {reason ? (
          <span
            id={reasonId}
            data-slot="git-commit-box-reason"
            className="min-w-0 flex-1 truncate typography-meta text-muted-foreground"
          >
            {reason}
          </span>
        ) : null}
      </div>
    </div>
  );
}
