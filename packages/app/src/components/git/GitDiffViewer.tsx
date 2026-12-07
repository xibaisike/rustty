import type { EditorAction } from "@ttyx/ui-kit/monaco";
import { DiffEditor, EditorHeader } from "@ttyx/ui-kit/monaco";
import { useEffect, useState } from "react";
import { PaneState } from "../../dock/components/surface/PaneState";
import { type FileDiff, fetchFileDiff } from "../../utils/gitApi";
import { monacoLanguageForPath } from "../filesystem/languages";
import { ColumnsIcon, RowsIcon, WarningIcon } from "../icons";
import { decodeGitDiffTarget } from "./GitPanel";

type Layout = "inline" | "sideBySide";

function MonacoDiff({ diff, layout }: { diff: FileDiff; layout: Layout }) {
  return (
    <DiffEditor
      className="git-diff__editor h-full"
      original={diff.oldText ?? ""}
      modified={diff.newText ?? ""}
      language={monacoLanguageForPath(diff.newPath ?? diff.oldPath ?? "")}
      unified={layout === "inline"}
      readOnly
      options={{
        fontSize: 12,
        lineNumbers: "on",
        hideUnchangedRegions: {
          enabled: true,
          contextLineCount: 3,
          minimumLineCount: 2,
          revealLineCount: 10,
        },
      }}
    />
  );
}

export function GitDiffViewer({ contentId }: { contentId: string }) {
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const [layout, setLayout] = useState<Layout>("inline");

  useEffect(() => {
    const controller = new AbortController();
    const target = decodeGitDiffTarget(contentId);
    setLoading(true);
    setError(null);
    void fetchFileDiff(
      { sessionId: target.sessionId, cwd: target.cwd },
      {
        path: target.path,
        oldPath: target.oldPath,
        source: target.source,
        stashId: target.stashId,
        commitId: target.commitId,
      },
      controller.signal,
    )
      .then(setDiff)
      .catch((reason) => {
        if (reason?.name !== "AbortError")
          setError(
            reason instanceof Error
              ? reason
              : new Error("Unable to load diff."),
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [contentId]);

  return (
    <GitDiffView
      diff={diff}
      error={error}
      loading={loading}
      layout={layout}
      onLayout={setLayout}
    />
  );
}

export function GitDiffView({
  diff,
  error,
  loading,
  layout,
  onLayout,
}: {
  diff: FileDiff | null;
  error: Error | null;
  loading: boolean;
  layout: Layout;
  onLayout: (layout: Layout) => void;
}) {
  const path = diff?.newPath ?? diff?.oldPath ?? null;
  const actions: EditorAction[] = [
    {
      id: "inline",
      icon: <RowsIcon />,
      label: "Inline diff",
      toggled: layout === "inline",
      onSelect: () => onLayout("inline"),
    },
    {
      id: "side",
      icon: <ColumnsIcon />,
      label: "Side-by-side diff",
      toggled: layout === "sideBySide",
      onSelect: () => onLayout("sideBySide"),
    },
  ];

  return (
    <section
      className="git-diff flex h-full min-h-0 w-full flex-col overflow-hidden bg-[color:var(--background)] text-foreground"
      aria-label="Git diff"
    >
      {/* The row the kit's diff surface wears, taken directly so the same
          anatomy frames the states where no editor is mounted. */}
      <EditorHeader path={path ?? undefined} actions={actions} />
      <div
        className="git-diff__content relative min-h-0 flex-1 overflow-auto"
        data-testid="git-diff-content"
      >
        {loading && <PaneState spin>Loading diff…</PaneState>}
        {error && (
          <div
            role="alert"
            className="m-3 flex items-start gap-1.5 rounded-md border border-[color-mix(in_srgb,var(--status-error)_24%,transparent)] bg-[color-mix(in_srgb,var(--status-error)_6%,transparent)] px-2 py-1.5 typography-micro text-[color:var(--destructive)]"
          >
            <WarningIcon size={14} className="mt-px shrink-0" />
            <span>{error.message}</span>
          </div>
        )}
        {!loading && !error && diff?.availability === "binary" && (
          <PaneState icon="file-2">Binary diff is unavailable.</PaneState>
        )}
        {!loading && !error && diff?.availability === "oversized" && (
          <PaneState icon="file-2">Diff exceeds the display limit.</PaneState>
        )}
        {!loading && !error && diff?.availability === "unavailable" && (
          <PaneState icon="file-2">Diff is unavailable.</PaneState>
        )}
        {!loading && !error && diff?.availability === "text" && (
          <MonacoDiff diff={diff} layout={layout} />
        )}
      </div>
    </section>
  );
}
