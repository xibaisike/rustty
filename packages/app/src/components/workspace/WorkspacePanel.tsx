import { Button, cn, Icon, Input } from "@ttyx/ui-kit";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useSessionController } from "../../controller/SessionController";
import { useActiveSession } from "../../dock/controller/ActiveSessionController";
import {
  dropTerminalSession,
  openTerminalSession,
} from "../../dock/sessionActions";
import type { Session } from "../../models/SessionModel";
import { useProjects } from "../../projects/ProjectsController";
import type { ProjectEntry } from "../../projects/projectsPersistence";
import { syncProjectsFromServer } from "../../projects/projectsSync";
import { requestSettingsOpen } from "../../settings/settingsIntents";
import { EmptyState, ErrorBanner } from "../common/primitives";
import { SessionRow } from "./SessionRow";
import "./workspace.scss";

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

const FOCUS_RING =
  "outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]";

/** The expander: a 20px gutter so a leaf row's spacer lines up with it. */
const TOGGLE_CLASS = cn(
  "inline-flex size-5 shrink-0 items-center justify-center rounded-[3px] text-muted-foreground hover:bg-interactive-hover hover:text-foreground",
  FOCUS_RING,
);

const LABEL_BUTTON_CLASS = cn(
  "flex min-w-0 flex-1 items-center gap-1.5 rounded-[3px] px-1 py-0.5 text-left",
  FOCUS_RING,
);

/** Revealed on hover, while a child has focus, and always on touch screens. */
const ROW_ACTIONS_CLASS =
  "flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 ease-out group-hover/project:opacity-100 group-focus-within/project:opacity-100 [@media(hover:none)]:opacity-100 motion-reduce:transition-none";

/**
 * A workspace's children: a guide rule under the expander's centre (row
 * padding 8px + half the 20px toggle), rows starting one 12px indent step
 * right of the workspace label.
 */
const CHILDREN_CLASS =
  "ml-[15px] flex flex-col gap-px border-l border-[color-mix(in_srgb,var(--foreground)_12%,transparent)] pb-1 pr-1 pl-[18px]";

const UNASSIGNED_KEY = "unassigned";
const projectKey = (id: string) => `project:${id}`;
const sessionKey = (name: string) => `session:${name}`;

/** The tree's rows in tab order; a collapsed project contributes no sessions. */
type TreeNode =
  | { key: string; kind: "project"; project: ProjectEntry; collapsed: boolean }
  | { key: string; kind: "label" }
  | { key: string; kind: "session"; session: Session };

/**
 * View — the shell's one left-rail panel, VS Code-native tree + filter:
 * compact header with active project and new-session popover trigger,
 * inline filter bar, flat hairline tree with collapsible project nodes and
 * nested sessions, and a pinned footer showing workspace & session counts.
 */
export function WorkspacePanel() {
  const { projects, activeId, collapsedIds, chooseProject, setGroupCollapsed } =
    useProjects();
  const { sessions, createSession, deleteSession } = useSessionController();
  const { activeSessionId, deleteSession: forgetActiveSession } =
    useActiveSession();

  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [message, setMessage] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [starting, setStarting] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [popoverProjectId, setPopoverProjectId] = useState<string>("");
  const [popoverName, setPopoverName] = useState("");

  const popoverRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    let cancelled = false;
    void syncProjectsFromServer()
      .then(() => {
        if (!cancelled) setStatus("ready");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setStatus("error");
        setMessage(messageOf(error, "The projects could not be read."));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!popoverOpen) return;
    const handleDown = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        setPopoverOpen(false);
      }
    };
    const handleKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setPopoverOpen(false);
    };
    document.addEventListener("mousedown", handleDown);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleDown);
      document.removeEventListener("keydown", handleKey);
    };
  }, [popoverOpen]);

  const handleSelect = useCallback((name: string) => {
    openTerminalSession(name);
  }, []);

  const handleDelete = useCallback(
    async (name: string) => {
      if (activeSessionId === name) forgetActiveSession(name);
      dropTerminalSession(name);
      await deleteSession(name);
    },
    [activeSessionId, forgetActiveSession, deleteSession],
  );

  const submitStart = useCallback(
    async (project: ProjectEntry) => {
      if (!starting) return;
      const name = starting.name.trim();
      if (!name) return;
      setMessage(null);
      try {
        // The empty cwd is the project's own root; the server validates it
        // against the named project and records the project on the session.
        await createSession(name, { project: project.id, cwd: "" });
        setStarting(null);
        openTerminalSession(name);
      } catch (error) {
        setMessage(messageOf(error, "The session could not be started."));
      }
    },
    [starting, createSession],
  );

  const submitPopoverStart = useCallback(async () => {
    const name = popoverName.trim();
    const target =
      projects.find((p) => p.id === popoverProjectId) ??
      projects.find((p) => p.id === activeId) ??
      projects[0];
    if (!name || !target) return;
    setMessage(null);
    try {
      await createSession(name, { project: target.id, cwd: "" });
      setPopoverOpen(false);
      setPopoverName("");
      openTerminalSession(name);
    } catch (error) {
      setMessage(messageOf(error, "The session could not be started."));
    }
  }, [popoverName, popoverProjectId, projects, activeId, createSession]);

  const normalizedQuery = query.trim().toLowerCase();
  const filtering = normalizedQuery.length > 0;

  const groups = useMemo(
    () =>
      projects
        .map((project) => {
          const owned = sessions.filter(
            (session) => session.project === project.id,
          );
          if (!filtering) {
            return { project, sessions: owned };
          }
          const projectMatches =
            project.alias.toLowerCase().includes(normalizedQuery) ||
            project.path.toLowerCase().includes(normalizedQuery);
          const matchedSessions = owned.filter((s) =>
            s.name.toLowerCase().includes(normalizedQuery),
          );
          if (!projectMatches && matchedSessions.length === 0) return null;
          return {
            project,
            sessions: projectMatches ? owned : matchedSessions,
          };
        })
        .filter(
          (entry): entry is { project: ProjectEntry; sessions: Session[] } =>
            entry !== null,
        ),
    [projects, sessions, filtering, normalizedQuery],
  );

  // A session that owns no project — or names one the client no longer
  // lists — belongs to the trailing group.
  const unassigned = useMemo(() => {
    const list = sessions.filter(
      (session) => !projects.some((project) => project.id === session.project),
    );
    if (!filtering) return list;
    return list.filter((s) => s.name.toLowerCase().includes(normalizedQuery));
  }, [projects, sessions, filtering, normalizedQuery]);

  // The keyboard cursor: the one row in the tree's tab sequence.
  const order = useMemo<TreeNode[]>(() => {
    const nodes: TreeNode[] = [];
    for (const { project, sessions: owned } of groups) {
      const collapsed = !filtering && collapsedIds.includes(project.id);
      nodes.push({
        key: projectKey(project.id),
        kind: "project",
        project,
        collapsed,
      });
      if (collapsed) continue;
      for (const session of owned) {
        nodes.push({ key: sessionKey(session.name), kind: "session", session });
      }
    }
    if (unassigned.length > 0) {
      nodes.push({ key: UNASSIGNED_KEY, kind: "label" });
      for (const session of unassigned) {
        nodes.push({ key: sessionKey(session.name), kind: "session", session });
      }
    }
    return nodes;
  }, [groups, unassigned, collapsedIds, filtering]);

  const treeRef = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<string | null>(null);

  // The cursor starts on the first row and falls back to it when its row
  // goes away (a deleted session, a removed project).
  useEffect(() => {
    if (cursor !== null && order.some((node) => node.key === cursor)) return;
    setCursor(order[0]?.key ?? null);
  }, [cursor, order]);

  const focusRow = useCallback((key: string) => {
    const row = Array.from(
      treeRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [],
    ).find((element) => element.dataset.treeKey === key);
    row?.focus();
  }, []);

  const handleTreeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("input, textarea")) return;
    const index = order.findIndex((node) => node.key === cursor);
    if (index < 0) return;
    const node = order[index];
    const move = (to: number) => {
      const next = order[Math.min(Math.max(to, 0), order.length - 1)];
      if (!next) return;
      event.preventDefault();
      setCursor(next.key);
      focusRow(next.key);
    };
    switch (event.key) {
      case "ArrowDown":
        move(index + 1);
        break;
      case "ArrowUp":
        move(index - 1);
        break;
      case "Home":
        move(0);
        break;
      case "End":
        move(order.length - 1);
        break;
      case "ArrowRight":
        if (node.kind === "project" && node.collapsed) {
          event.preventDefault();
          setGroupCollapsed(node.project.id, false);
        } else {
          move(index + 1);
        }
        break;
      case "ArrowLeft":
        if (node.kind === "project" && !node.collapsed) {
          event.preventDefault();
          setGroupCollapsed(node.project.id, true);
        } else if (node.kind === "session") {
          for (let above = index - 1; above >= 0; above -= 1) {
            if (order[above].kind !== "session") {
              move(above);
              break;
            }
          }
        }
        break;
      case "Enter":
        // Enter on a control inside the row belongs to that control.
        if (event.target !== event.currentTarget) return;
        if (node.kind === "project") chooseProject(node.project.id);
        else if (node.kind === "session") handleSelect(node.session.name);
        break;
    }
  };

  const activeProject = projects.find((project) => project.id === activeId);
  const visibleSessionCount =
    groups.reduce((sum, g) => sum + g.sessions.length, 0) + unassigned.length;
  const runningSessionCount = sessions.filter(
    (s) => s.state === "running",
  ).length;

  const renderSession = (session: Session, key: string) => (
    <SessionRow
      key={session.name}
      session={session}
      active={session.name === activeSessionId}
      treeKey={key}
      focused={cursor === key}
      onSelect={handleSelect}
      onDelete={(name) => void handleDelete(name)}
    />
  );

  return (
    <section
      aria-label="Workspace"
      className="workspace-panel flex h-full min-h-0 flex-col text-foreground"
    >
      <header className="workspace-header relative flex h-9 shrink-0 items-center gap-1 border-b border-border pr-1 pl-2.5">
        <span className="workspace-header__kicker">Workspace</span>
        <h2 className="min-w-0 flex-1 truncate text-[12px] font-medium text-foreground">
          {activeProject?.alias ?? "Projects"}
        </h2>
        <Button
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label="New session"
          title="New session"
          onClick={() => {
            const initial = activeProject?.id ?? projects[0]?.id ?? "";
            setPopoverProjectId(initial);
            setPopoverName("");
            setPopoverOpen((open) => !open);
          }}
        >
          <Icon name="add" className="size-3.5" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label="Manage workspaces"
          title="Manage workspaces"
          onClick={() => requestSettingsOpen("files")}
        >
          <Icon name="settings" className="size-3.5" />
        </Button>

        {popoverOpen && projects.length > 0 ? (
          <form
            ref={popoverRef}
            className="workspace-popover"
            aria-label="Quick start session"
            onSubmit={(e) => {
              e.preventDefault();
              void submitPopoverStart();
            }}
          >
            <div className="workspace-popover__title">New session</div>
            <label className="workspace-popover__field">
              <span>Project</span>
              <select
                className="workspace-popover__select"
                aria-label="Target project"
                value={popoverProjectId}
                onChange={(e) => setPopoverProjectId(e.target.value)}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.alias}
                  </option>
                ))}
              </select>
            </label>
            <label className="workspace-popover__field">
              <span>Session name</span>
              <Input
                inputSize="compact"
                autoFocus
                placeholder="e.g. shell-1"
                aria-label="New session name"
                value={popoverName}
                onChange={(e) => setPopoverName(e.target.value)}
              />
            </label>
            <div className="workspace-popover__actions">
              <Button type="submit" size="xs" disabled={!popoverName.trim()}>
                Start
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => setPopoverOpen(false)}
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
      </header>

      <div className="workspace-filter border-b border-border px-2 py-1.5">
        <div className="workspace-filter__box">
          <Icon
            name="search"
            className="workspace-filter__icon size-3.5"
            aria-hidden="true"
          />
          <Input
            inputSize="compact"
            className="workspace-filter__input"
            placeholder="Filter projects & sessions"
            aria-label="Filter workspace"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query ? (
            <button
              type="button"
              className="workspace-filter__clear"
              aria-label="Clear workspace filter"
              onClick={() => setQuery("")}
            >
              <Icon name="close" className="size-3" />
            </button>
          ) : null}
        </div>
      </div>

      {message !== null && (
        <div className="mx-2 mt-2">
          <ErrorBanner message={message} onDismiss={() => setMessage(null)} />
        </div>
      )}

      <div
        ref={treeRef}
        role="tree"
        aria-label="Projects"
        className="workspace-tree flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1 py-1.5"
        onKeyDown={handleTreeKeyDown}
        onFocusCapture={(event) => {
          const key = (event.target as HTMLElement).closest<HTMLElement>(
            '[role="treeitem"]',
          )?.dataset.treeKey;
          if (key && key !== cursor) setCursor(key);
        }}
      >
        {groups.map(({ project, sessions: groupSessions }) => {
          const active = project.id === activeId;
          const collapsed = !filtering && collapsedIds.includes(project.id);
          const key = projectKey(project.id);
          const editing = starting?.id === project.id;
          return (
            <div key={project.id} role="none" className="flex flex-col">
              <div
                role="treeitem"
                aria-level={1}
                aria-expanded={!collapsed}
                aria-selected={active}
                data-tree-key={key}
                tabIndex={cursor === key ? 0 : -1}
                className={cn(
                  "group/project flex min-h-[28px] items-center gap-1 rounded-[4px] pr-1 pl-1.5 hover:bg-interactive-hover",
                  active &&
                    "bg-[color-mix(in_srgb,var(--primary)_10%,transparent)]",
                  FOCUS_RING,
                )}
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest("button")) return;
                  setGroupCollapsed(project.id, !collapsed);
                }}
              >
                <button
                  type="button"
                  className={TOGGLE_CLASS}
                  aria-label={`${collapsed ? "Expand" : "Collapse"} ${project.alias}`}
                  onClick={() => setGroupCollapsed(project.id, !collapsed)}
                >
                  <Icon
                    name="arrow-right-s"
                    className={cn(
                      "size-3.5 transition-transform duration-150 ease-out motion-reduce:transition-none",
                      !collapsed && "rotate-90",
                    )}
                  />
                </button>
                <button
                  type="button"
                  aria-current={active ? "true" : undefined}
                  title={project.path}
                  onClick={() => chooseProject(project.id)}
                  className={LABEL_BUTTON_CLASS}
                >
                  <Icon
                    name={collapsed ? "folder-2" : "folder-open"}
                    className={cn(
                      "size-3.5 shrink-0",
                      active
                        ? "text-[var(--primary)]"
                        : "text-muted-foreground",
                    )}
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span
                      className={cn(
                        "truncate text-[12.5px] leading-tight",
                        active && "font-medium text-[var(--primary-text)]",
                      )}
                    >
                      {project.alias}
                    </span>
                    <span className="truncate font-mono text-[10px] leading-tight text-muted-foreground">
                      {project.path}
                    </span>
                  </span>
                </button>
                {active ? (
                  <span
                    role="img"
                    aria-label="Active project"
                    className="size-1.5 shrink-0 rounded-full bg-[var(--status-success)]"
                  />
                ) : null}
                <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-muted-foreground group-hover/project:hidden group-focus-within/project:hidden">
                  {groupSessions.length}
                </span>
                <span className={ROW_ACTIONS_CLASS}>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-5"
                    aria-label={`New session in ${project.alias}`}
                    title="New session"
                    onClick={() => setStarting({ id: project.id, name: "" })}
                  >
                    <Icon name="add" className="size-3.5" />
                  </Button>
                </span>
              </div>
              {collapsed && !editing ? null : (
                <div
                  role="group"
                  aria-label={`Sessions in ${project.alias}`}
                  className={CHILDREN_CLASS}
                >
                  {starting?.id === project.id ? (
                    <div className="my-1 flex items-center gap-1 rounded-[4px] border border-border bg-card p-1.5">
                      <Input
                        inputSize="compact"
                        autoFocus
                        placeholder="Session name"
                        aria-label={`Session name in ${project.alias}`}
                        value={starting.name}
                        onChange={(e) =>
                          setStarting({ id: project.id, name: e.target.value })
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void submitStart(project);
                          if (e.key === "Escape") setStarting(null);
                        }}
                      />
                      <Button
                        size="xs"
                        onClick={() => void submitStart(project)}
                        disabled={!starting.name.trim()}
                      >
                        Start
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => setStarting(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : null}
                  {collapsed ? null : groupSessions.length > 0 ? (
                    groupSessions.map((session) =>
                      renderSession(session, sessionKey(session.name)),
                    )
                  ) : (
                    <p className="m-0 px-2 py-1 text-[11px] text-muted-foreground">
                      No sessions
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {unassigned.length > 0 ? (
          <div role="none" className="flex flex-col">
            <div
              role="treeitem"
              aria-level={1}
              data-tree-key={UNASSIGNED_KEY}
              tabIndex={cursor === UNASSIGNED_KEY ? 0 : -1}
              className={cn(
                "flex min-h-[26px] items-center gap-1 rounded-[4px] px-1.5 py-1",
                FOCUS_RING,
              )}
            >
              <span
                className="inline-flex size-5 shrink-0"
                aria-hidden="true"
              />
              <span className="flex min-w-0 items-center gap-1.5 px-1">
                <span
                  className="inline-flex size-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span className="truncate text-[11px] font-medium tracking-[0.04em] uppercase text-muted-foreground">
                  No project
                </span>
              </span>
            </div>
            <ul
              role="group"
              aria-label="Sessions with no project"
              className={CHILDREN_CLASS}
            >
              {unassigned.map((session) =>
                renderSession(session, sessionKey(session.name)),
              )}
            </ul>
          </div>
        ) : null}

        {filtering && groups.length === 0 && unassigned.length === 0 ? (
          <div className="p-2">
            <EmptyState
              title="No matches"
              detail={`Nothing matches "${query.trim()}".`}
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
          </div>
        ) : null}

        {status === "loading" && (
          <p className="m-0 px-2 py-1 text-[11px] text-muted-foreground">
            Reading projects…
          </p>
        )}
      </div>

      <footer className="workspace-footer flex h-7 shrink-0 items-center justify-between gap-2 border-t border-border px-2.5 font-mono text-[10.5px] text-muted-foreground">
        <span>
          {projects.length} {projects.length === 1 ? "project" : "projects"}
        </span>
        <span className="inline-flex items-center gap-2">
          <span>
            {filtering ? `${visibleSessionCount}/` : ""}
            {sessions.length} {sessions.length === 1 ? "session" : "sessions"}
          </span>
          {runningSessionCount > 0 ? (
            <span className="workspace-footer__running">
              <span className="workspace-footer__dot" aria-hidden="true" />
              {runningSessionCount} live
            </span>
          ) : null}
        </span>
      </footer>
    </section>
  );
}
