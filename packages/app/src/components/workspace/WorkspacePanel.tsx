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
import { SessionRow } from "./SessionRow";

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

const FOCUS_RING =
  "outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]";

/** The expander: a 20px gutter so a leaf row's spacer lines up with it. */
const TOGGLE_CLASS = cn(
  "inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-interactive-hover hover:text-foreground",
  FOCUS_RING,
);

const LABEL_BUTTON_CLASS = cn(
  "flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-0.5 text-left",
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
  "ml-[17px] flex flex-col gap-0.5 border-l border-[color-mix(in_srgb,var(--foreground)_8%,transparent)] pb-1 pr-1 pl-[26px]";

const UNASSIGNED_KEY = "unassigned";
const projectKey = (id: string) => `project:${id}`;
const sessionKey = (name: string) => `session:${name}`;

/** The tree's rows in tab order; a collapsed project contributes no sessions. */
type TreeNode =
  | { key: string; kind: "project"; project: ProjectEntry; collapsed: boolean }
  | { key: string; kind: "label" }
  | { key: string; kind: "session"; session: Session };

/**
 * View — the shell's one left-rail panel, a tree: every registered project
 * is a level-1 node, the sessions it owns sit one level beneath it on a
 * guide rule, and a trailing "No project" node holds the sessions no
 * project owns. Workspaces themselves are added, aliased and removed in
 * Settings → Files; the panel only starts sessions, and shows the reason
 * the server gives when it refuses one.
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
  const [starting, setStarting] = useState<{
    id: string;
    name: string;
  } | null>(null);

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

  const groups = useMemo(
    () =>
      projects.map((project) => ({
        project,
        sessions: sessions.filter((session) => session.project === project.id),
      })),
    [projects, sessions],
  );

  // A session that owns no project — or names one the client no longer
  // lists — belongs to the trailing group.
  const unassigned = useMemo(
    () =>
      sessions.filter(
        (session) =>
          !projects.some((project) => project.id === session.project),
      ),
    [projects, sessions],
  );

  // The keyboard cursor: the one row in the tree's tab sequence.
  const order = useMemo<TreeNode[]>(() => {
    const nodes: TreeNode[] = [];
    for (const { project, sessions: owned } of groups) {
      const collapsed = collapsedIds.includes(project.id);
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
  }, [groups, unassigned, collapsedIds]);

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
      className="flex h-full min-h-0 flex-col text-foreground"
    >
      <header className="flex h-9 shrink-0 items-center gap-1 border-b pr-1 pl-2">
        <h2 className="min-w-0 flex-1 truncate typography-meta font-medium text-muted-foreground">
          {activeProject?.alias ?? "Workspace"}
        </h2>
        <Button
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label="Manage workspaces"
          title="Manage workspaces"
          onClick={() => requestSettingsOpen("files")}
        >
          <Icon name="settings" />
        </Button>
      </header>
      {message !== null && (
        <div
          role="alert"
          className="m-2 rounded-md border px-2 py-1 typography-micro text-[color:var(--status-warning)]"
        >
          {message}
        </div>
      )}
      <div
        ref={treeRef}
        role="tree"
        aria-label="Projects"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto p-1"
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
          const collapsed = collapsedIds.includes(project.id);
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
                  "group/project flex items-center gap-1 rounded-md pr-1 pl-2 hover:bg-interactive-hover",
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
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span
                      className={cn(
                        "truncate typography-meta",
                        active && "font-medium text-[var(--primary-text)]",
                      )}
                    >
                      {project.alias}
                    </span>
                    <span className="truncate typography-micro text-muted-foreground">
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
                <span className={ROW_ACTIONS_CLASS}>
                  <Button
                    size="xs"
                    variant="ghost"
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
                    <div className="flex items-center gap-1 px-1 py-1">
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
                    <p className="m-0 px-2 py-1 typography-micro text-muted-foreground">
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
                "flex items-center gap-1 rounded-md px-2 py-1.5",
                FOCUS_RING,
              )}
            >
              <span
                className="inline-flex size-5 shrink-0"
                aria-hidden="true"
              />
              {/* The icon slot a workspace row fills, kept as space so the
                  label lines up with the workspace names above it. */}
              <span className="flex min-w-0 items-center gap-1.5 px-1">
                <span
                  className="inline-flex size-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span className="truncate typography-meta text-muted-foreground">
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
        {status === "loading" && (
          <p className="m-0 px-2 py-1 typography-micro text-muted-foreground">
            Reading projects…
          </p>
        )}
      </div>
    </section>
  );
}
