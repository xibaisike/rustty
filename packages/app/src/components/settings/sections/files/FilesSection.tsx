import { useCallback, useEffect, useState } from "react";
import {
  FILE_EDITORS,
  type FileEditor,
  OPEN_AREAS,
  type OpenArea,
} from "../../../../files/routing";
import {
  addRoutingRule,
  removeRoutingRule,
  resetFileRouting,
  setDefaultOpenArea,
  updateRoutingRule,
  useFileRouting,
} from "../../../../files/store";
import { useProjects } from "../../../../projects/ProjectsController";
import {
  registerProject,
  removeProject as unregisterProject,
} from "../../../../projects/projectsApi";
import type { ProjectEntry } from "../../../../projects/projectsPersistence";
import { syncProjectsFromServer } from "../../../../projects/projectsSync";

const AREA_LABELS: Record<OpenArea, string> = {
  center: "Center",
  right: "Right zone",
  bottom: "Bottom zone",
  float: "Floating zone",
};

const EDITOR_LABELS: Record<FileEditor, string> = {
  monaco: "Monaco",
  vim: "Vim (terminal)",
  notebook: "Notebook",
};

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * The Files tab: the registered workspaces (add, alias, remove), suffix →
 * editor rules (longest suffix wins), and the default open area. Rules
 * apply to the next activation; open tabs are untouched.
 */
export function FilesSection() {
  const { rules, defaultArea } = useFileRouting();
  const { projects, addProject, renameProject, removeProject } = useProjects();
  const [suffix, setSuffix] = useState("");
  const [editor, setEditor] = useState<FileEditor>("vim");
  const [error, setError] = useState<string | null>(null);
  const [workspaceAlias, setWorkspaceAlias] = useState("");
  const [workspacePath, setWorkspacePath] = useState("");
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{
    id: string;
    alias: string;
  } | null>(null);

  // The server owns the workspace list; the panel may not be mounted to
  // have synced it, so reconcile before showing it.
  useEffect(() => {
    void syncProjectsFromServer().catch(() => undefined);
  }, []);

  const add = (): void => {
    const result = addRoutingRule(suffix, editor);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError(null);
    setSuffix("");
  };

  const addWorkspace = useCallback(async () => {
    const target = workspacePath.trim();
    if (!target) return;
    setWorkspaceError(null);
    try {
      const registered = await registerProject(target);
      const name = workspaceAlias.trim();
      addProject({
        id: registered.id,
        alias:
          name ||
          registered.path.split("/").filter(Boolean).pop() ||
          registered.id,
        path: registered.path,
      });
      setWorkspaceAlias("");
      setWorkspacePath("");
    } catch (error) {
      setWorkspaceError(messageOf(error, "The workspace could not be added."));
    }
  }, [addProject, workspaceAlias, workspacePath]);

  const submitRename = useCallback(() => {
    if (!renaming) return;
    const name = renaming.alias.trim();
    if (name) renameProject(renaming.id, name);
    setRenaming(null);
  }, [renaming, renameProject]);

  const remove = useCallback(
    async (project: ProjectEntry) => {
      setWorkspaceError(null);
      try {
        await unregisterProject(project.id);
        removeProject(project.id);
      } catch (error) {
        setWorkspaceError(
          messageOf(error, "The workspace could not be removed."),
        );
      }
    },
    [removeProject],
  );

  return (
    <div className="ttyd-settings__section" data-testid="settings-files">
      <div className="ttyd-settings__group">
        <h3 className="ttyd-settings__section-label">Workspaces</h3>
        {projects.length === 0 ? (
          <p className="ttyd-settings__hint">No workspaces yet.</p>
        ) : (
          <div className="ttyd-settings__list">
            {projects.map((project) => (
              <div
                className="ttyd-settings__item"
                key={project.id}
                data-testid={`workspace-${project.id}`}
              >
                {renaming?.id === project.id ? (
                  <>
                    <div className="ttyd-settings__field ttyd-settings__field--grow">
                      <label
                        className="ttyd-settings__field-label"
                        htmlFor="files-workspace-rename"
                      >
                        Alias
                      </label>
                      <input
                        id="files-workspace-rename"
                        className="ttyd-settings__input"
                        aria-label={`Alias for ${project.alias}`}
                        value={renaming.alias}
                        onChange={(event) =>
                          setRenaming({
                            id: project.id,
                            alias: event.target.value,
                          })
                        }
                        onKeyDown={(event) => {
                          if (event.key === "Enter") submitRename();
                          if (event.key === "Escape") setRenaming(null);
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      className="ttyd-settings__button"
                      onClick={submitRename}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      className="ttyd-settings__button"
                      onClick={() => setRenaming(null)}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    <span className="ttyd-settings__item-main">
                      <span className="ttyd-settings__item-title">
                        {project.alias}
                      </span>
                      <span className="ttyd-settings__item-meta">
                        {project.path}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="ttyd-settings__button"
                      aria-label={`Rename ${project.alias}`}
                      onClick={() =>
                        setRenaming({ id: project.id, alias: project.alias })
                      }
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      className="ttyd-settings__button ttyd-settings__button--destructive"
                      aria-label={`Remove ${project.alias}`}
                      onClick={() => void remove(project)}
                    >
                      Remove
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
        <div className="ttyd-settings__grid">
          <div className="ttyd-settings__field">
            <label
              className="ttyd-settings__field-label"
              htmlFor="files-workspace-alias"
            >
              Alias
            </label>
            <input
              id="files-workspace-alias"
              className="ttyd-settings__input"
              placeholder="Optional, defaults to the folder name"
              value={workspaceAlias}
              onChange={(event) => setWorkspaceAlias(event.target.value)}
            />
          </div>
          <div className="ttyd-settings__field">
            <label
              className="ttyd-settings__field-label"
              htmlFor="files-workspace-path"
            >
              Path
            </label>
            <input
              id="files-workspace-path"
              className="ttyd-settings__input"
              placeholder="/home/you/project"
              autoComplete="off"
              value={workspacePath}
              onChange={(event) => setWorkspacePath(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void addWorkspace();
              }}
            />
          </div>
        </div>
        {workspaceError ? (
          <p className="ttyd-settings__error" role="alert">
            {workspaceError}
          </p>
        ) : null}
        <div className="ttyd-settings__actions">
          <button
            type="button"
            className="ttyd-settings__button"
            disabled={!workspacePath.trim()}
            onClick={() => void addWorkspace()}
          >
            Add workspace
          </button>
        </div>
        <p className="ttyd-settings__hint">
          Each workspace lists its sessions in the Workspace panel. Removing one
          keeps its sessions running.
        </p>
      </div>

      <div className="ttyd-settings__field">
        <label
          className="ttyd-settings__field-label"
          htmlFor="files-default-area"
        >
          Default open area
        </label>
        <select
          id="files-default-area"
          className="ttyd-settings__select"
          value={defaultArea}
          onChange={(event) =>
            setDefaultOpenArea(event.target.value as OpenArea)
          }
        >
          {OPEN_AREAS.map((area) => (
            <option key={area} value={area}>
              {AREA_LABELS[area]}
            </option>
          ))}
        </select>
        <p className="ttyd-settings__hint">
          New editors, vim terminals, and notebooks open here unless a caller
          asks for a specific area.
        </p>
      </div>

      <div className="ttyd-settings__group">
        <h3 className="ttyd-settings__section-label">Editor by file suffix</h3>
        {rules.length === 0 ? (
          <p className="ttyd-settings__hint">
            No rules yet. Files open in Monaco.
          </p>
        ) : (
          <div className="ttyd-settings__list">
            {rules.map((rule) => (
              <div
                className="ttyd-settings__item"
                key={rule.suffix}
                data-testid={`rule-${rule.suffix}`}
              >
                <span className="ttyd-settings__item-main">
                  <span className="ttyd-settings__item-title">
                    .{rule.suffix}
                  </span>
                </span>
                <select
                  className="ttyd-settings__select"
                  aria-label={`Editor for ${rule.suffix}`}
                  value={rule.editor}
                  onChange={(event) =>
                    updateRoutingRule(
                      rule.suffix,
                      event.target.value as FileEditor,
                    )
                  }
                >
                  {FILE_EDITORS.map((value) => (
                    <option key={value} value={value}>
                      {EDITOR_LABELS[value]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="ttyd-settings__button"
                  aria-label={`Remove ${rule.suffix}`}
                  onClick={() => removeRoutingRule(rule.suffix)}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="ttyd-settings__group">
        <h3 className="ttyd-settings__section-label">Add a rule</h3>
        <div className="ttyd-settings__grid">
          <div className="ttyd-settings__field">
            <label
              className="ttyd-settings__field-label"
              htmlFor="files-suffix"
            >
              Suffix or file name
            </label>
            <input
              id="files-suffix"
              className="ttyd-settings__input"
              placeholder="py or spec.md"
              value={suffix}
              onChange={(event) => setSuffix(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") add();
              }}
            />
          </div>
          <div className="ttyd-settings__field">
            <label
              className="ttyd-settings__field-label"
              htmlFor="files-editor"
            >
              Editor
            </label>
            <select
              id="files-editor"
              className="ttyd-settings__select"
              value={editor}
              onChange={(event) => setEditor(event.target.value as FileEditor)}
            >
              {FILE_EDITORS.map((value) => (
                <option key={value} value={value}>
                  {EDITOR_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
        </div>
        {error ? (
          <p className="ttyd-settings__error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="ttyd-settings__actions">
          <button type="button" className="ttyd-settings__button" onClick={add}>
            Add rule
          </button>
        </div>
      </div>

      <div className="ttyd-settings__actions ttyd-settings__actions--footer">
        <button
          type="button"
          className="ttyd-settings__button ttyd-settings__button--destructive"
          onClick={() => {
            resetFileRouting();
            setError(null);
            setSuffix("");
          }}
        >
          Reset file settings
        </button>
      </div>
    </div>
  );
}
