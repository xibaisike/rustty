import { isServerAvailable } from "../server/endpoint";
import { apiUrl } from "../utils/apiUrl";
import { activeSessionApi } from "./controller/ActiveSessionController";
import {
  closeInstance,
  openSurface,
} from "./controller/SurfaceZonesController";
import { TERMINAL_SURFACE_ID } from "./surface/surfaceInstances";
import type { PaneHost } from "./zone/zoneHosts";

/**
 * The sessions-layer seam (design D7): creating a session, and opening one's
 * terminal as a center-homed surface instance. The sessions panel, the
 * welcome overlay, and the strip's new-terminal action all run through here,
 * so "new terminal" is one composition everywhere.
 */

export interface CreateSessionOptions {
  /** `vim` spawns the editor on `path` instead of the default shell command. */
  editor?: "vim";
  path?: string;
  /**
   * Workspace-relative directory the session's shell starts in (the file
   * explorer's "Open With..."). The server validates it against the file
   * root before the session exists; omitted → the manager's default cwd.
   */
  cwd?: string;
  /**
   * The project the request applies to; the working directory is validated
   * against that project's root and the session records the project.
   */
  project?: string;
}

type CreateResult = "created" | "exists" | "rejected";

/**
 * POST /api/sessions and classify the answer. The body names only the editor
 * kind and path — argv is the server's decision (design D6).
 */
async function postSession(
  name: string,
  options?: CreateSessionOptions,
): Promise<CreateResult> {
  try {
    const res = await fetch(apiUrl("/api/sessions"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, ...options }),
    });
    if (res.status === 409) return "exists";
    return res.ok ? "created" : "rejected";
  } catch (e) {
    console.error("[ttyd] failed to create session:", e);
    return "rejected";
  }
}

/**
 * Create a session by name. An existing 409 counts as success (the session is
 * there), which is what the plain "new terminal" flow wants.
 */
export async function createSession(
  name: string,
  options?: CreateSessionOptions,
): Promise<boolean> {
  return (await postSession(name, options)) !== "rejected";
}

/** Activate the session and show its terminal in the center. */
export function openTerminalSession(name: string): void {
  activeSessionApi.activateSession(name);
  openSurface(TERMINAL_SURFACE_ID, name, { home: "center" });
}

/** The strip's "+" action: start a new session and join the strip with it. */
export async function requestNewTerminal(): Promise<string | null> {
  // No server: the Settings → Server section is the only way back, so the
  // action stays a no-op instead of creating a phantom tab.
  if (!isServerAvailable()) return null;
  const name = `new-${Date.now()}`;
  if (!(await createSession(name))) return null;
  openTerminalSession(name);
  return name;
}

/**
 * Per-page map from a workspace path to the vim session showing it, so opening
 * the same file twice reuses one editor (and survives a reload, when the
 * session itself survived).
 */
const VIM_SESSIONS_KEY = "ttyd-vim-sessions";
const VIM_NAME_ATTEMPTS = 3;

let vimSessions: Map<string, string> | null = null;

function vimSessionMap(): Map<string, string> {
  if (vimSessions) return vimSessions;
  const map = new Map<string, string>();
  try {
    const raw = sessionStorage.getItem(VIM_SESSIONS_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        for (const [path, name] of Object.entries(parsed)) {
          if (typeof name === "string" && name) map.set(path, name);
        }
      }
    }
  } catch {
    // Storage unavailable or corrupt: start empty rather than fail an open.
  }
  vimSessions = map;
  return map;
}

function persistVimSessions(): void {
  try {
    sessionStorage.setItem(
      VIM_SESSIONS_KEY,
      JSON.stringify(Object.fromEntries(vimSessionMap())),
    );
  } catch {
    // A failed write only loses reuse across reloads.
  }
}

function rememberVimSession(path: string, name: string): void {
  vimSessionMap().set(path, name);
  persistVimSessions();
}

/** The vim session already showing `path`, if this page opened one. */
export function vimSessionForPath(path: string): string | null {
  return vimSessionMap().get(path) ?? null;
}

/** Forget a path once its vim session is gone. */
export function forgetVimSessionPath(path: string): void {
  if (!vimSessionMap().delete(path)) return;
  persistVimSessions();
}

function forgetVimSessionName(name: string): void {
  const map = vimSessionMap();
  let changed = false;
  for (const [path, session] of map) {
    if (session === name) {
      map.delete(path);
      changed = true;
    }
  }
  if (changed) persistVimSessions();
}

function vimSessionName(path: string, attempt: number): string {
  const base = path.replace(/\\/g, "/").split("/").pop() || "file";
  const safe = base.replace(/[^\w.-]+/g, "_");
  const suffix = attempt === 0 ? "" : `-${attempt}`;
  return `vim-${safe}-${Date.now()}${suffix}`;
}

/**
 * Create (or reuse) the vim session for `path`, then show its terminal in
 * `home`. A name collision means the existing session belongs to something
 * else, so the attempt is retried under a new name instead of being adopted.
 */
export async function openVimFile(
  path: string,
  home: PaneHost,
): Promise<string | null> {
  let name = vimSessionForPath(path);
  if (!name) {
    for (let attempt = 0; attempt < VIM_NAME_ATTEMPTS && !name; attempt += 1) {
      const candidate = vimSessionName(path, attempt);
      const result = await postSession(candidate, { editor: "vim", path });
      if (result === "created") {
        rememberVimSession(path, candidate);
        name = candidate;
      } else if (result === "rejected") {
        return null;
      }
    }
    if (!name) return null;
  }
  activeSessionApi.activateSession(name);
  openSurface(TERMINAL_SURFACE_ID, name, { home });
  return name;
}

/** A session deleted server-side: its terminal instance leaves the workspace. */
export function dropTerminalSession(name: string): void {
  closeInstance(TERMINAL_SURFACE_ID, name);
  forgetVimSessionName(name);
}

/** Test seam: forget the per-page vim session map. */
export function __resetVimSessionsForTests(): void {
  vimSessions = null;
  try {
    sessionStorage.removeItem(VIM_SESSIONS_KEY);
  } catch {
    // Nothing stored.
  }
}
