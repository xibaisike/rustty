import { apiUrl } from "./apiUrl";

export interface ProcessRecord {
  pid: number;
  ppid: number | null;
  command: string;
  state: string | null;
  cwd: string | null;
}

export type ListenerProtocol = "tcp" | "udp";

export interface ListenerRecord {
  protocol: ListenerProtocol;
  localAddress: string;
  localPort: number;
  pid: number;
  command: string | null;
}

export type SessionProcessState = "running" | "notStarted" | "unavailable";

export interface SessionProcessGroup {
  name: string;
  state: SessionProcessState;
  processes: ProcessRecord[];
  listeners: ListenerRecord[];
}

export interface ProcessSnapshot {
  /** "ready" when /proc inspection worked; "unavailable" tells the UI to
   * show its inspection-unavailable state rather than empty data. */
  state: "ready" | "unavailable";
  sessions: SessionProcessGroup[];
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

function number(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label} response is malformed.`);
  }
  return value;
}

function optionalString(
  value: unknown,
  label: string,
): string | null {
  if (value === undefined || value === null) return null;
  return string(value, label);
}

function optionalNumber(value: unknown, label: string): number | null {
  if (value === undefined || value === null) return null;
  return number(value, label);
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

function parseProcess(value: unknown): ProcessRecord {
  const record = object(value, "Process");
  return {
    pid: number(record.pid, "Process"),
    ppid: optionalNumber(record.ppid, "Process"),
    command: string(record.command, "Process"),
    state: optionalString(record.state, "Process"),
    cwd: optionalString(record.cwd, "Process"),
  };
}

function parseListener(value: unknown): ListenerRecord {
  const record = object(value, "Listener");
  return {
    protocol: enumValue(record.protocol, ["tcp", "udp"] as const, "Listener"),
    localAddress: string(record.localAddress, "Listener"),
    localPort: number(record.localPort, "Listener"),
    pid: number(record.pid, "Listener"),
    command: optionalString(record.command, "Listener"),
  };
}

function parseGroup(value: unknown): SessionProcessGroup {
  const group = object(value, "Session processes");
  return {
    name: string(group.name, "Session processes"),
    state: enumValue(
      group.state,
      ["running", "notStarted", "unavailable"] as const,
      "Session processes",
    ),
    processes: array(group.processes, parseProcess, "Session processes"),
    listeners: array(group.listeners, parseListener, "Session processes"),
  };
}

export function parseProcessSnapshot(value: unknown): ProcessSnapshot {
  const snapshot = object(value, "Process snapshot");
  return {
    state: enumValue(
      snapshot.state,
      ["ready", "unavailable"] as const,
      "Process snapshot",
    ),
    sessions: array(snapshot.sessions, parseGroup, "Process snapshot"),
  };
}

export async function fetchProcessSnapshot(opts?: {
  signal?: AbortSignal;
}): Promise<ProcessSnapshot> {
  const response = await fetch(
    apiUrl("/api/sessions/processes"),
    opts?.signal ? { signal: opts.signal } : undefined,
  );
  if (!response.ok) {
    throw new Error(`Process snapshot request failed (${response.status}).`);
  }
  return parseProcessSnapshot(await response.json());
}
