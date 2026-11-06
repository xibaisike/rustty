import {
  GitApiError,
  fetchBranches,
  fetchChanges,
  fetchRepositoryContext,
  fetchStashes,
  fetchTags,
  runBranchOperation,
  runChangesOperation,
  runStashOperation,
  type BranchOperation,
  type BranchesResponse,
  type ChangesOperation,
  type ChangesResponse,
  type GitRequestContext,
  type RepositoryContext,
  type StashOperation,
  type StashesResponse,
  type TagsResponse,
} from "../utils/gitApi";

export interface GitData {
  context: Extract<RepositoryContext, { state: "ready" }>;
  changes: ChangesResponse;
  branches: BranchesResponse;
  stashes: StashesResponse;
  tags: TagsResponse;
}

export type GitQuerySnapshot =
  | {
      status: "unavailable";
      data: null;
      refreshing: false;
      error: null;
      refreshError: null;
    }
  | {
      status: "loading";
      data: null;
      refreshing: false;
      error: null;
      refreshError: null;
    }
  | {
      status: "notARepository";
      data: null;
      refreshing: false;
      error: null;
      refreshError: null;
    }
  | {
      status: "error";
      data: null;
      refreshing: false;
      error: Error;
      refreshError: null;
    }
  | {
      status: "ready";
      data: GitData;
      refreshing: boolean;
      error: null;
      refreshError: Error | null;
    };

export interface GitQueryClient {
  context: typeof fetchRepositoryContext;
  changes: typeof fetchChanges;
  branches: typeof fetchBranches;
  stashes: typeof fetchStashes;
  tags: typeof fetchTags;
  stashOperation: typeof runStashOperation;
  branchOperation: typeof runBranchOperation;
  changesOperation: typeof runChangesOperation;
}

const defaultClient: GitQueryClient = {
  context: fetchRepositoryContext,
  changes: fetchChanges,
  branches: fetchBranches,
  stashes: fetchStashes,
  tags: fetchTags,
  stashOperation: runStashOperation,
  branchOperation: runBranchOperation,
  changesOperation: runChangesOperation,
};

const unavailable: GitQuerySnapshot = {
  status: "unavailable",
  data: null,
  refreshing: false,
  error: null,
  refreshError: null,
};

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error("Unable to load Git data.");
}

/**
 * Model — owns the Git query state, runs requests, merges results.
 * Imports nothing from React. The client is injected at the composition root.
 */
export class GitQueryModel {
  private snapshot: GitQuerySnapshot = unavailable;
  private context: GitRequestContext | null = null;
  private controller: AbortController | null = null;
  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly client: GitQueryClient = defaultClient,
    private readonly coalesceMs = 80,
  ) {}

  getSnapshot = (): GitQuerySnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publish(snapshot: GitQuerySnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }

  setContext(context: GitRequestContext | null): void {
    if (
      context?.sessionId === this.context?.sessionId &&
      context?.cwd === this.context?.cwd
    )
      return;
    this.context = context;
    this.cancelPending();
    this.generation += 1;
    if (!context) {
      this.publish(unavailable);
      return;
    }
    this.publish({
      status: "loading",
      data: null,
      refreshing: false,
      error: null,
      refreshError: null,
    });
    void this.load(false);
  }

  refresh(): Promise<void> {
    return this.load(this.snapshot.status === "ready");
  }

  invalidate(): void {
    if (!this.context || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.refresh();
    }, this.coalesceMs);
  }

  async performStash(
    operation: StashOperation,
    options?: { stashId?: string; message?: string },
  ): Promise<void> {
    if (!this.context) throw new Error("No active Git repository.");
    await this.client.stashOperation(this.context, operation, options);
    await this.refresh();
  }

  async performBranch(
    operation: BranchOperation,
    options: { name?: string; startPoint?: string; newName?: string },
  ): Promise<void> {
    if (!this.context) throw new Error("No active Git repository.");
    await this.client.branchOperation(this.context, operation, {
      name: options.name,
      startPoint: options.startPoint,
      newName: options.newName,
    });
    // The operation may move the head or add a branch: refresh everything.
    await this.refresh();
  }

  async performChanges(operation: ChangesOperation): Promise<void> {
    if (!this.context) throw new Error("No active Git repository.");
    await this.client.changesOperation(this.context, operation);
    await this.refresh();
  }

  private async load(preserveData: boolean): Promise<void> {
    const context = this.context;
    if (!context) return;
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const generation = ++this.generation;
    const previous =
      this.snapshot.status === "ready" ? this.snapshot.data : null;
    if (preserveData && previous) {
      this.publish({
        status: "ready",
        data: previous,
        refreshing: true,
        error: null,
        refreshError: null,
      });
    } else if (this.snapshot.status !== "loading") {
      this.publish({
        status: "loading",
        data: null,
        refreshing: false,
        error: null,
        refreshError: null,
      });
    }
    try {
      const repository = await this.client.context(context, controller.signal);
      if (generation !== this.generation || controller.signal.aborted) return;
      if (repository.state === "notARepository") {
        this.publish({
          status: "notARepository",
          data: null,
          refreshing: false,
          error: null,
          refreshError: null,
        });
        return;
      }
      const [changes, branches, stashes, tags] = await Promise.all([
        this.client.changes(context, controller.signal),
        this.client.branches(context, controller.signal),
        this.client.stashes(context, controller.signal),
        this.client.tags(context, controller.signal),
      ]);
      if (generation !== this.generation || controller.signal.aborted) return;
      this.publish({
        status: "ready",
        data: { context: repository, changes, branches, stashes, tags },
        refreshing: false,
        error: null,
        refreshError: null,
      });
    } catch (error) {
      if (generation !== this.generation || controller.signal.aborted) return;
      const failure = asError(error);
      if (preserveData && previous) {
        this.publish({
          status: "ready",
          data: previous,
          refreshing: false,
          error: null,
          refreshError: failure,
        });
      } else if (
        failure instanceof GitApiError &&
        (failure.code === "not_a_repository" || failure.code === "permission_denied")
      ) {
        this.publish({
          status: "notARepository",
          data: null,
          refreshing: false,
          error: null,
          refreshError: null,
        });
      } else {
        this.publish({
          status: "error",
          data: null,
          refreshing: false,
          error: failure,
          refreshError: null,
        });
      }
    }
  }

  private cancelPending(): void {
    this.controller?.abort();
    this.controller = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  dispose(): void {
    this.cancelPending();
    this.generation += 1;
    this.listeners.clear();
  }
}
