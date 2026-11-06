import { apiUrl } from "./apiUrl";

export type ChangeState = "staged" | "unstaged" | "untracked";
export type DiffSource = ChangeState | "stash" | "commit";
export type DiffAvailability = "text" | "binary" | "oversized" | "unavailable";
export type DiffLineKind = "context" | "addition" | "deletion";
export type StashOperation =
  | "push"
  | "apply"
  | "pop"
  | "drop"
  | "pushStaged"
  | "rename";
export type BranchOperation =
  | "create"
  | "switch"
  | "rename"
  | "delete"
  | "pull"
  | "push"
  | "createTag";
/** Whole-working-tree mutations behind the changes toolbar. */
export type ChangesOperation = "stageAll" | "discardAll";

export type RepositoryContext =
  | { state: "ready"; repository: string; head: string | null }
  | { state: "notARepository" };

export interface ChangeEntry {
  path: string;
  oldPath: string | null;
  states: ChangeState[];
  /** Porcelain index column (HEAD → index letter), reported by the service
   * (`A`, `M`, `D`, `R`, `C`, or `?` for untracked). Absent for
   * unstaged-only entries. */
  index?: string;
  /** Porcelain working-tree column (index → working tree letter), reported by
   * the service. Absent for staged-only entries. */
  working_dir?: string;
}

export interface ChangesResponse {
  entries: ChangeEntry[];
  clean: boolean;
  truncated: boolean;
}

export interface BranchEntry {
  name: string;
  remote: boolean;
  current: boolean;
  commit: string;
  reachableCommits: number | null;
  ahead: number | null;
  behind: number | null;
}

export interface BranchesResponse {
  branches: BranchEntry[];
  truncated: boolean;
}

export interface StashEntry {
  id: string;
  message: string;
  createdAt: string | null;
}

export interface StashesResponse {
  entries: StashEntry[];
  truncated: boolean;
}

export interface CommitEntry {
  id: string;
  summary: string;
  author: string;
  committedAt: string | null;
}

export interface CommitsResponse {
  commits: CommitEntry[];
  truncated: boolean;
}

export interface CommitFileEntry {
  path: string;
  oldPath: string | null;
  status: string;
}

export interface CommitFilesResponse {
  files: CommitFileEntry[];
  truncated: boolean;
}

export interface TagEntry {
  name: string;
  commit: string;
  message: string | null;
}

export interface TagsResponse {
  tags: TagEntry[];
  truncated: boolean;
}

export interface DiffLine {
  kind: DiffLineKind;
  oldLine: number | null;
  newLine: number | null;
  content: string;
  noNewline: boolean;
}

export interface DiffHunk {
  header: string;
  lines: DiffLine[];
}

export interface FileDiff {
  oldPath: string | null;
  newPath: string | null;
  availability: DiffAvailability;
  hunks: DiffHunk[];
  truncated: boolean;
  oldText: string | null;
  newText: string | null;
}

export interface StashDetail {
  id: string;
  files: FileDiff[];
  truncated: boolean;
}

export interface GitRequestContext {
  sessionId: string;
  cwd: string;
}

export interface StashOperationResponse {
  stashes: StashesResponse;
  changes: ChangesResponse;
}

export interface ChangesOperationResponse {
  changes: ChangesResponse;
}

export interface BranchOperationResponse {
  branches: BranchesResponse;
  context: RepositoryContext;
}

export interface GitApiErrorBody {
  error: string;
  message: string;
  path?: string;
}

export class GitApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly path?: string;

  constructor(status: number, body: GitApiErrorBody) {
    super(body.message);
    this.name = "GitApiError";
    this.status = status;
    this.code = body.error;
    this.path = body.path;
  }
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} response is malformed.`);
  }
  return value as Record<string, unknown>;
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string")
    throw new Error(`${label} response is malformed.`);
  return value;
}

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean")
    throw new Error(`${label} response is malformed.`);
  return value;
}

function nullableString(value: unknown, label: string): string | null {
  if (value === null) return null;
  return string(value, label);
}

function optionalString(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  return string(value, label);
}

function nullableNumber(value: unknown, label: string): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label} response is malformed.`);
  }
  return value;
}

function array<T>(
  value: unknown,
  parse: (item: unknown) => T,
  label: string,
): T[] {
  if (!Array.isArray(value)) throw new Error(`${label} response is malformed.`);
  return value.map(parse);
}

function enumValue<T extends string>(
  value: unknown,
  values: readonly T[],
  label: string,
): T {
  if (typeof value !== "string" || !values.includes(value as T)) {
    throw new Error(`${label} response is malformed.`);
  }
  return value as T;
}

export function parseRepositoryContext(value: unknown): RepositoryContext {
  const response = object(value, "Git context");
  if (response.state === "notARepository") return { state: "notARepository" };
  if (response.state !== "ready")
    throw new Error("Git context response is malformed.");
  return {
    state: "ready",
    repository: string(response.repository, "Git context"),
    head: nullableString(response.head, "Git context"),
  };
}

function parseChange(value: unknown): ChangeEntry {
  const entry = object(value, "Git changes");
  const path = string(entry.path, "Git changes");
  const oldPath = nullableString(entry.oldPath, "Git changes");
  const states: ChangeState[] = array(
    entry.states,
    (state) =>
      enumValue(state, ["staged", "unstaged", "untracked"], "Git changes"),
    "Git changes",
  );
  return {
    path,
    oldPath,
    states,
    // The service reports porcelain columns; the kit's status letters read
    // them by their upstream names.
    index: optionalString(entry.index, "Git changes"),
    working_dir: optionalString(entry.workingDir, "Git changes"),
  };
}

export function parseChanges(value: unknown): ChangesResponse {
  const response = object(value, "Git changes");
  return {
    entries: array(response.entries, parseChange, "Git changes"),
    clean: boolean(response.clean, "Git changes"),
    truncated: boolean(response.truncated, "Git changes"),
  };
}

export function parseBranches(value: unknown): BranchesResponse {
  const response = object(value, "Git branches");
  return {
    branches: array(
      response.branches,
      (value) => {
        const branch = object(value, "Git branches");
        return {
          name: string(branch.name, "Git branches"),
          remote: boolean(branch.remote, "Git branches"),
          current: boolean(branch.current, "Git branches"),
          commit: string(branch.commit, "Git branches"),
          reachableCommits: nullableNumber(
            branch.reachableCommits,
            "Git branches",
          ),
          ahead: nullableNumber(branch.ahead, "Git branches"),
          behind: nullableNumber(branch.behind, "Git branches"),
        };
      },
      "Git branches",
    ),
    truncated: boolean(response.truncated, "Git branches"),
  };
}

export function parseStashes(value: unknown): StashesResponse {
  const response = object(value, "Git stashes");
  return {
    entries: array(
      response.entries,
      (value) => {
        const entry = object(value, "Git stashes");
        return {
          id: string(entry.id, "Git stashes"),
          message: string(entry.message, "Git stashes"),
          createdAt: nullableString(entry.createdAt, "Git stashes"),
        };
      },
      "Git stashes",
    ),
    truncated: boolean(response.truncated, "Git stashes"),
  };
}

function parseFileDiff(value: unknown): FileDiff {
  const response = object(value, "Git diff");
  return {
    oldPath: nullableString(response.oldPath, "Git diff"),
    newPath: nullableString(response.newPath, "Git diff"),
    availability: enumValue(
      response.availability,
      ["text", "binary", "oversized", "unavailable"],
      "Git diff",
    ),
    hunks: array(
      response.hunks,
      (value) => {
        const hunk = object(value, "Git diff");
        return {
          header: string(hunk.header, "Git diff"),
          lines: array(
            hunk.lines,
            (value) => {
              const line = object(value, "Git diff");
              return {
                kind: enumValue(
                  line.kind,
                  ["context", "addition", "deletion"],
                  "Git diff",
                ),
                oldLine: nullableNumber(line.oldLine, "Git diff"),
                newLine: nullableNumber(line.newLine, "Git diff"),
                content: string(line.content, "Git diff"),
                noNewline: boolean(line.noNewline, "Git diff"),
              };
            },
            "Git diff",
          ),
        };
      },
      "Git diff",
    ),
    truncated: boolean(response.truncated, "Git diff"),
    oldText: nullableString(response.oldText ?? null, "Git diff"),
    newText: nullableString(response.newText ?? null, "Git diff"),
  };
}

export const parseDiff = parseFileDiff;

export function parseCommits(value: unknown): CommitsResponse {
  const response = object(value, "Git commits");
  return {
    commits: array(
      response.commits,
      (value) => {
        const commit = object(value, "Git commits");
        return {
          id: string(commit.id, "Git commits"),
          summary: string(commit.summary, "Git commits"),
          author: string(commit.author, "Git commits"),
          committedAt: nullableString(commit.committedAt, "Git commits"),
        };
      },
      "Git commits",
    ),
    truncated: boolean(response.truncated, "Git commits"),
  };
}

export function parseCommitFiles(value: unknown): CommitFilesResponse {
  const response = object(value, "Git commit files");
  return {
    files: array(
      response.files,
      (value) => {
        const entry = object(value, "Git commit files");
        return {
          path: string(entry.path, "Git commit files"),
          oldPath: nullableString(entry.oldPath, "Git commit files"),
          status: string(entry.status, "Git commit files"),
        };
      },
      "Git commit files",
    ),
    truncated: boolean(response.truncated, "Git commit files"),
  };
}

export function parseTags(value: unknown): TagsResponse {
  const response = object(value, "Git tags");
  return {
    tags: array(
      response.tags,
      (value) => {
        const tag = object(value, "Git tags");
        return {
          name: string(tag.name, "Git tags"),
          commit: string(tag.commit, "Git tags"),
          message: nullableString(tag.message, "Git tags"),
        };
      },
      "Git tags",
    ),
    truncated: boolean(response.truncated, "Git tags"),
  };
}

export function parseStashDetail(value: unknown): StashDetail {
  const response = object(value, "Git stash detail");
  return {
    id: string(response.id, "Git stash detail"),
    files: array(response.files, parseFileDiff, "Git stash detail"),
    truncated: boolean(response.truncated, "Git stash detail"),
  };
}

async function gitRequest<T>(
  path: string,
  init: RequestInit,
  parse: (value: unknown) => T,
): Promise<T> {
  const response = await fetch(apiUrl(`/api/git${path}`), init);
  if (!response.ok) {
    let body: Partial<GitApiErrorBody> = {};
    try {
      body = (await response.json()) as Partial<GitApiErrorBody>;
    } catch {
      // Preserve a typed error when a proxy returns a non-JSON response.
    }
    throw new GitApiError(response.status, {
      error: body.error ?? "request_failed",
      message: body.message ?? `Git request failed: ${response.status}`,
      path: body.path,
    });
  }
  return parse(await response.json());
}

function contextParams(
  context: GitRequestContext,
  limit?: number,
): URLSearchParams {
  const params = new URLSearchParams({
    cwd: context.cwd,
    sessionId: context.sessionId,
  });
  if (limit) params.set("limit", String(limit));
  return params;
}

export function fetchRepositoryContext(
  context: GitRequestContext,
  signal?: AbortSignal,
) {
  return gitRequest(
    `/context?${contextParams(context)}`,
    { signal },
    parseRepositoryContext,
  );
}

export function fetchChanges(
  context: GitRequestContext,
  signal?: AbortSignal,
  limit?: number,
) {
  return gitRequest(
    `/changes?${contextParams(context, limit)}`,
    { signal },
    parseChanges,
  );
}

export function fetchBranches(
  context: GitRequestContext,
  signal?: AbortSignal,
  limit?: number,
) {
  return gitRequest(
    `/branches?${contextParams(context, limit)}`,
    { signal },
    parseBranches,
  );
}

export function fetchStashes(
  context: GitRequestContext,
  signal?: AbortSignal,
  limit?: number,
) {
  return gitRequest(
    `/stashes?${contextParams(context, limit)}`,
    { signal },
    parseStashes,
  );
}

export function fetchStashDetail(
  context: GitRequestContext,
  stashId: string,
  signal?: AbortSignal,
  limit?: number,
) {
  return gitRequest(
    `/stashes/${encodeURIComponent(stashId)}?${contextParams(context, limit)}`,
    { signal },
    parseStashDetail,
  );
}

export function fetchCommits(
  context: GitRequestContext,
  options: { ref: string; limit?: number; cursor?: string },
  signal?: AbortSignal,
) {
  const params = contextParams(context, options.limit);
  params.set("ref", options.ref);
  if (options.cursor) params.set("cursor", options.cursor);
  return gitRequest(`/commits?${params}`, { signal }, parseCommits);
}

export function fetchCommitFiles(
  context: GitRequestContext,
  commitId: string,
  signal?: AbortSignal,
  limit?: number,
) {
  return gitRequest(
    `/commits/${encodeURIComponent(commitId)}/files?${contextParams(context, limit)}`,
    { signal },
    parseCommitFiles,
  );
}

export function fetchTags(
  context: GitRequestContext,
  signal?: AbortSignal,
  limit?: number,
) {
  return gitRequest(
    `/tags?${contextParams(context, limit)}`,
    { signal },
    parseTags,
  );
}

export function fetchFileDiff(
  context: GitRequestContext,
  request: {
    path: string;
    oldPath?: string;
    source: DiffSource;
    stashId?: string;
    commitId?: string;
  },
  signal?: AbortSignal,
) {
  const params = contextParams(context);
  params.set("path", request.path);
  params.set("source", request.source);
  if (request.oldPath) params.set("oldPath", request.oldPath);
  if (request.stashId) params.set("stashId", request.stashId);
  if (request.source === "commit" && request.commitId) {
    params.set("commitId", request.commitId);
  }
  return gitRequest(`/diff?${params}`, { signal }, parseDiff);
}

export function runChangesOperation(
  context: GitRequestContext,
  operation: ChangesOperation,
  signal?: AbortSignal,
): Promise<ChangesOperationResponse> {
  return gitRequest(
    "/changes",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...context, operation }),
      signal,
    },
    (value) => {
      const response = object(value, "Git changes operation");
      return { changes: parseChanges(response.changes) };
    },
  );
}

export function runBranchOperation(
  context: GitRequestContext,
  operation: BranchOperation,
  options: { name?: string; startPoint?: string; newName?: string },
  signal?: AbortSignal,
) {
  return gitRequest(
    "/branch",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...context,
        operation,
        name: options.name ?? null,
        startPoint: options.startPoint ?? null,
        newName: options.newName ?? null,
      }),
      signal,
    },
    (value) => {
      const response = object(value, "Git branch operation");
      return {
        branches: parseBranches(response.branches),
        context: parseRepositoryContext(response.context),
      };
    },
  );
}

export function runStashOperation(
  context: GitRequestContext,
  operation: StashOperation,
  options?: { stashId?: string; message?: string; signal?: AbortSignal },
) {
  return gitRequest(
    "/stash",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...context,
        operation,
        stashId: options?.stashId ?? null,
        message: options?.message ?? null,
      }),
      signal: options?.signal,
    },
    (value) => {
      const response = object(value, "Git stash operation");
      return {
        stashes: parseStashes(response.stashes),
        changes: parseChanges(response.changes),
      };
    },
  );
}
