import { createStore, type StoreApi } from "zustand/vanilla";

import type {
  PersistedProjectsState,
  ProjectEntry,
} from "./projectsPersistence";

/**
 * Model — the user's project list and which one the workspace acts on.
 *
 * Plain class, no React import, no IO: the persistence seam is injected as
 * load/save functions, so the model never touches localStorage itself.
 */

export interface ProjectsState {
  projects: readonly ProjectEntry[];
  /** The project the workspace files and the VS Code runtime act on. */
  activeId: string | null;
  /** The project groups the panel shows collapsed. */
  collapsedIds: readonly string[];
}

export interface ProjectsApi extends ProjectsState {
  /** Replace the list (the server's listing, merged with the aliases). */
  setProjects: (projects: readonly ProjectEntry[]) => void;
  addProject: (project: ProjectEntry) => void;
  renameProject: (id: string, alias: string) => void;
  removeProject: (id: string) => void;
  chooseProject: (id: string) => void;
  setGroupCollapsed: (id: string, collapsed: boolean) => void;
}

export interface ProjectsModelOptions {
  load: () => PersistedProjectsState;
  save: (state: PersistedProjectsState) => void;
}

export class ProjectsModel {
  /** The zustand vanilla store: the state plus its notification plumbing. */
  readonly store: StoreApi<ProjectsState>;

  readonly #save: ProjectsModelOptions["save"];

  constructor(options: ProjectsModelOptions) {
    this.#save = options.save;
    const saved = options.load();
    this.store = createStore<ProjectsState>(() => ({
      projects: saved.projects,
      activeId: saved.activeId,
      collapsedIds: saved.collapsed ?? [],
    }));
  }

  setProjects = (projects: readonly ProjectEntry[]): void => {
    this.store.setState((state) => {
      // A project that left the server leaves the list; the active project
      // falls back to one that is still there, and a collapsed group for a
      // project that is gone stops being remembered.
      const next = [...projects];
      const activeId =
        state.activeId !== null &&
        next.some((project) => project.id === state.activeId)
          ? state.activeId
          : (next[0]?.id ?? null);
      const collapsed = state.collapsedIds.filter((id) =>
        next.some((project) => project.id === id),
      );
      this.#save({ projects: next, activeId, collapsed: [...collapsed] });
      return { projects: next, activeId, collapsedIds: collapsed };
    });
  };

  addProject = (project: ProjectEntry): void => {
    this.store.setState((state) => {
      const next = [
        ...state.projects.filter((entry) => entry.id !== project.id),
        project,
      ];
      const activeId = state.activeId ?? project.id;
      this.#save({
        projects: next,
        activeId,
        collapsed: [...state.collapsedIds],
      });
      return { projects: next, activeId };
    });
  };

  renameProject = (id: string, alias: string): void => {
    this.store.setState((state) => {
      const next = state.projects.map((entry) =>
        entry.id === id ? { ...entry, alias } : entry,
      );
      this.#save({
        projects: [...next],
        activeId: state.activeId,
        collapsed: [...state.collapsedIds],
      });
      return { projects: next };
    });
  };

  removeProject = (id: string): void => {
    this.store.setState((state) => {
      const next = state.projects.filter((entry) => entry.id !== id);
      const activeId =
        state.activeId === id ? (next[0]?.id ?? null) : state.activeId;
      const collapsed = state.collapsedIds.filter((entry) => entry !== id);
      this.#save({ projects: next, activeId, collapsed: [...collapsed] });
      return { projects: next, activeId, collapsedIds: collapsed };
    });
  };

  chooseProject = (id: string): void => {
    this.store.setState((state) => {
      if (state.activeId === id) return state;
      this.#save({
        projects: [...state.projects],
        activeId: id,
        collapsed: [...state.collapsedIds],
      });
      return { activeId: id };
    });
  };

  setGroupCollapsed = (id: string, collapsed: boolean): void => {
    this.store.setState((state) => {
      const next = collapsed
        ? [...state.collapsedIds.filter((entry) => entry !== id), id]
        : state.collapsedIds.filter((entry) => entry !== id);
      // Nothing changed — an id already collapsed, or one that is not.
      if (next.length === state.collapsedIds.length) return state;
      this.#save({
        projects: [...state.projects],
        activeId: state.activeId,
        collapsed: [...next],
      });
      return { collapsedIds: next };
    });
  };
}
