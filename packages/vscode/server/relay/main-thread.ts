import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type {
  MainThreadHandler,
  Notifier,
  RemoteUri,
  Rpc,
} from "@ttyx/vscode-protocol";
import { asObject, NAME_BY_NID, NID } from "@ttyx/vscode-protocol";
import type { Mirror } from "./documents.js";
import type { DocumentCandidate } from "./glob.js";
import { globToRegExp, matchesSelector } from "./glob.js";
import { markdownText } from "./markdown.js";
import type { OutputChannels } from "./output-channels.js";
import { createOutputChannels } from "./output-channels.js";
import type { TreeViews } from "./tree-views.js";
import { createTreeViews } from "./tree-views.js";
import { decodePath, isDocumentPath, toRemoteUri } from "./uri.js";

const SKIP_DIRECTORIES = new Set([
  "node_modules",
  "target",
  ".git",
  "out",
  "dist",
]);
const MAX_DEPTH = 5;
const MAX_ENTRIES = 5000;

type Aggregate = "completion" | "list" | "first";

interface Feature {
  register: string;
  provide: string;
  aggregate: Aggregate;
}

const FEATURES: Readonly<Record<string, Feature>> = Object.freeze({
  _executeCompletionItemProvider: {
    register: "$registerCompletionsProvider",
    provide: "$provideCompletionItems",
    aggregate: "completion",
  },
  _executeHoverProvider: {
    register: "$registerHoverProvider",
    provide: "$provideHover",
    aggregate: "list",
  },
  _executeSignatureHelpProvider: {
    register: "$registerSignatureHelpProvider",
    provide: "$provideSignatureHelp",
    aggregate: "first",
  },
  _executeDefinitionProvider: {
    register: "$registerDefinitionSupport",
    provide: "$provideDefinition",
    aggregate: "list",
  },
  _executeReferenceProvider: {
    register: "$registerReferenceSupport",
    provide: "$provideReferences",
    aggregate: "list",
  },
  _executeDocumentSymbolProvider: {
    register: "$registerDocumentSymbolProvider",
    provide: "$provideDocumentSymbols",
    aggregate: "list",
  },
  _executeFormatDocumentProvider: {
    register: "$registerDocumentFormattingSupport",
    provide: "$provideDocumentFormattingEdits",
    aggregate: "list",
  },
});

const REGISTER_METHODS = new Set(
  Object.values(FEATURES).map((feature) => feature.register),
);

export const STATUS_BAR_SET_METHOD = "ttyx/statusBar/setEntry";
export const STATUS_BAR_DISPOSE_METHOD = "ttyx/statusBar/disposeEntry";
export const STATUS_BAR_ACTIVATE_METHOD = "ttyx/statusBar/activate";
export const COMMANDS_REGISTER_METHOD = "ttyx/commands/register";
export const COMMANDS_UNREGISTER_METHOD = "ttyx/commands/unregister";
export const COMMANDS_EXECUTE_METHOD = "ttyx/commands/execute";

interface WirePosition {
  lineNumber: number;
  column: number;
}

/** The short completion DTO the exthost answers with. */
interface CompletionDto {
  a?: unknown;
  b?: unknown;
  c?: unknown;
  d?: unknown;
  e?: unknown;
  f?: unknown;
  g?: unknown;
  h?: unknown;
  i?: unknown;
  j?: unknown;
  k?: unknown;
  l?: unknown;
  m?: unknown;
  n?: unknown;
  o?: unknown;
  p?: unknown;
}

type CompletionCommand =
  | { $ident: string }
  | { id: unknown; title: undefined; arguments: unknown };

interface CompletionItem {
  label: unknown;
  kind: unknown;
  detail: unknown;
  documentation: unknown;
  sortText: unknown;
  filterText: unknown;
  preselect: unknown;
  insertText: unknown;
  insertTextRules: unknown;
  range: unknown;
  additionalTextEdits: unknown;
  tags: unknown;
  commitCharacters?: string[];
  command?: CompletionCommand;
}

export interface MainThread {
  providers: Map<string, Map<unknown, unknown>>;
  commands: Map<string, { extensionId: unknown }>;
  unknown: Set<string>;
  root: string;
  outputChannels: OutputChannels;
  treeViews: TreeViews;
  activateStatusBar(command: unknown): Promise<unknown> | undefined;
  activateTreeItem(command: unknown): Promise<unknown> | undefined;
  executeCommand(id: unknown, args: unknown): Promise<unknown>;
  dispatch(nid: number, method: string, args: unknown): unknown;
}

function wirePosition(value: unknown): WirePosition {
  const record = asObject(value);
  if (
    record &&
    typeof record.lineNumber === "number" &&
    typeof record.column === "number"
  )
    return { lineNumber: record.lineNumber, column: record.column };
  if (
    record &&
    typeof record.line === "number" &&
    typeof record.character === "number"
  )
    return { lineNumber: record.line + 1, column: record.character + 1 };
  return { lineNumber: 1, column: 1 };
}

function emptyResult(aggregate: Aggregate): unknown {
  if (aggregate === "completion") return { suggestions: [], incomplete: false };
  if (aggregate === "first") return undefined;
  return [];
}

// The completion RPC answers with the short DTO the suggest model consumes,
// while the API command converter reads the long form.
function toCompletionItem(
  dto: CompletionDto,
  defaultRanges: unknown,
): CompletionItem {
  const item: CompletionItem = {
    label: dto.a,
    kind: dto.b,
    detail: dto.c,
    documentation: dto.d,
    sortText: dto.e,
    filterText: dto.f,
    preselect: dto.g,
    insertText: dto.h,
    insertTextRules: dto.i,
    range: dto.j ?? defaultRanges,
    additionalTextEdits: dto.l,
    tags: dto.m,
  };
  if (typeof dto.k === "string") item.commitCharacters = dto.k.split("");
  if (typeof dto.n === "string") item.command = { $ident: dto.n };
  else if (dto.o !== undefined)
    item.command = { id: dto.o, title: undefined, arguments: dto.p };
  return item;
}

async function containsPattern(
  root: string,
  relative: string,
  depth: number,
  patterns: RegExp[],
  budget: { visited: number },
): Promise<boolean> {
  if (depth > MAX_DEPTH || budget.visited > MAX_ENTRIES) return false;
  let entries: Dirent[];
  try {
    entries = await readdir(join(root, relative), { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    budget.visited += 1;
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    if (patterns.some((pattern) => pattern.test(child))) return true;
    if (entry.isDirectory() && !SKIP_DIRECTORIES.has(entry.name)) {
      if (await containsPattern(root, child, depth + 1, patterns, budget))
        return true;
    }
  }
  return false;
}

// `color`/`backgroundColor` are a CSS color string or a ThemeColor.
function statusColor(value: unknown): unknown {
  if (typeof value === "string") return value;
  return asObject(value)?.id;
}

// `$setEntry` wire order (ExtHostStatusBarEntry.update): entryId, id,
// extensionId, name, text, tooltip, hasTooltipProvider, command, color,
// backgroundColor, isLeftAligned, priority, accessibilityInformation.
function statusEntry(args: unknown[]) {
  const [
    entryId,
    id,
    extensionId,
    name,
    text,
    tooltip,
    ,
    command,
    color,
    backgroundColor,
    isLeftAligned,
    priority,
  ] = args ?? [];
  const commandRecord = command as
    | { id?: unknown; title?: unknown; arguments?: unknown }
    | null
    | undefined;
  return {
    entryId,
    id,
    extensionId,
    name,
    text: typeof text === "string" ? text : "",
    tooltip: markdownText(tooltip),
    command: commandRecord
      ? {
          id: commandRecord.id,
          title: commandRecord.title,
          arguments: commandRecord.arguments,
        }
      : null,
    color: statusColor(color),
    backgroundColor: statusColor(backgroundColor),
    alignment: isLeftAligned ? "left" : "right",
    priority: typeof priority === "number" ? priority : 0,
  };
}

export function createMainThread({
  rpc,
  mirror,
  authority,
  root,
  timeoutMs = 25000,
  log = () => {},
  notify = () => {},
  contributedViews = {},
}: {
  rpc: Rpc;
  mirror: Mirror;
  authority: string;
  root: string;
  timeoutMs?: number;
  log?: (message: string) => void;
  notify?: Notifier;
  contributedViews?: Record<string, string>;
}): MainThread {
  const providers = new Map<string, Map<unknown, unknown>>();
  const commands = new Map<string, { extensionId: unknown }>();
  const diagnostics = new Map<string, Map<string, { markers: unknown[] }>>();
  const diagnosticUris = new Map<string, unknown>();
  const unknown = new Set<string>();
  const outputChannels = createOutputChannels({ notify });
  const treeViews = createTreeViews({
    rpc,
    notify,
    log,
    contributedViews,
    timeoutMs,
  });

  function register(method: string, handle: unknown, selector: unknown): void {
    if (!providers.has(method)) providers.set(method, new Map());
    providers.get(method)?.set(handle, selector);
  }

  function unregister(handle: unknown): void {
    for (const table of providers.values()) table.delete(handle);
  }

  function matchingHandles(
    method: string,
    candidate: DocumentCandidate,
  ): unknown[] {
    const table = providers.get(method);
    if (!table) return [];
    return [...table.entries()]
      .filter(([, selector]) => matchesSelector(selector, candidate))
      .map(([handle]) => handle);
  }

  async function provide(
    feature: Feature,
    handle: unknown,
    resource: RemoteUri,
    position: WirePosition,
    extra: unknown,
  ): Promise<unknown> {
    const options = { cancellation: true, timeoutMs };
    const target = NID.ExtHostLanguageFeatures;
    switch (feature.provide) {
      case "$provideDocumentSymbols":
        return rpc.call(target, feature.provide, [handle, resource], options);
      case "$provideDefinition":
        return rpc.call(
          target,
          feature.provide,
          [handle, resource, position],
          options,
        );
      case "$provideDocumentFormattingEdits":
        return rpc.call(
          target,
          feature.provide,
          [handle, resource, extra],
          options,
        );
      case "$provideHover":
        return rpc.call(
          target,
          feature.provide,
          [handle, resource, position, null],
          options,
        );
      case "$provideReferences":
        return rpc.call(
          target,
          feature.provide,
          [handle, resource, position, { includeDeclaration: true }],
          options,
        );
      case "$provideCompletionItems":
        return rpc.call(
          target,
          feature.provide,
          [
            handle,
            resource,
            position,
            {
              triggerKind: extra ? 1 : 0,
              triggerCharacter: extra,
            },
          ],
          options,
        );
      case "$provideSignatureHelp":
        return rpc.call(
          target,
          feature.provide,
          [
            handle,
            resource,
            position,
            { triggerKind: extra ? 2 : 1, isRetrigger: false },
          ],
          options,
        );
      default:
        return undefined;
    }
  }

  // A contributed command lives in the exthost; the relay only forwards it,
  // with the arguments the caller passed spread the way the exthost expects.
  function runContributed(id: string, args: unknown): Promise<unknown> {
    return rpc.call(
      NID.ExtHostCommands,
      "$executeContributedCommand",
      [id, ...(Array.isArray(args) ? args : [])],
      { timeoutMs },
    );
  }

  async function executeProviderCommand(id: string, args: unknown) {
    const feature = FEATURES[id];
    if (!feature) return undefined;
    const list = args as unknown[] | null | undefined;
    const resource = toRemoteUri(list?.[0], authority);
    if (!resource) return emptyResult(feature.aggregate);
    const path = decodePath(resource);
    const candidate: DocumentCandidate = {
      scheme: resource.scheme,
      path: path as string,
      languageId: mirror.languageIdOf(path as string) ?? "plaintext",
    };
    const handles = matchingHandles(feature.register, candidate);
    if (!handles.length) return emptyResult(feature.aggregate);
    const position = wirePosition(list?.[1]);
    const extra =
      feature.aggregate === "completion" || feature.aggregate === "first"
        ? typeof list?.[2] === "string"
          ? list[2]
          : undefined
        : (list?.[2] ?? { tabSize: 4, insertSpaces: true });

    const results: { handle: unknown; result: unknown }[] = [];
    for (const handle of handles) {
      const result = await provide(feature, handle, resource, position, extra);
      results.push({ handle, result });
    }

    if (feature.aggregate === "completion") {
      const suggestions: CompletionItem[] = [];
      let incomplete = false;
      for (const { handle, result } of results) {
        if (!result) continue;
        const record = asObject(result);
        const items = Array.isArray(record?.b) ? record.b : [];
        for (const dto of items)
          suggestions.push(toCompletionItem(dto as CompletionDto, record?.a));
        if (record?.c) incomplete = true;
        if (record?.x !== undefined) {
          await rpc
            .call(NID.ExtHostLanguageFeatures, "$releaseCompletionItems", [
              handle,
              record.x,
            ])
            .catch(() => {});
        }
      }
      return { suggestions, incomplete };
    }

    if (feature.aggregate === "first") {
      const found = results.find(
        ({ result }) => result !== undefined && result !== null,
      );
      for (const { handle, result } of results) {
        const id = asObject(result)?.id;
        if (id !== undefined) {
          await rpc
            .call(NID.ExtHostLanguageFeatures, "$releaseSignatureHelp", [
              handle,
              id,
            ])
            .catch(() => {});
        }
      }
      return found?.result;
    }

    const flattened: unknown[] = [];
    for (const { result } of results) {
      if (Array.isArray(result)) flattened.push(...result);
      else if (result !== undefined && result !== null) flattened.push(result);
    }
    return flattened;
  }

  function markersFor(path: string): unknown[] {
    const merged: unknown[] = [];
    for (const table of diagnostics.values()) {
      const entry = table.get(path);
      if (entry) merged.push(...entry.markers);
    }
    return merged;
  }

  async function echoDiagnostics(paths: string[]): Promise<void> {
    const data: [unknown, unknown[]][] = [];
    for (const path of paths) {
      const uri = diagnosticUris.get(path);
      if (!uri) continue;
      data.push([uri, markersFor(path)]);
    }
    if (!data.length) return;
    await rpc.call(NID.ExtHostDiagnostics, "$acceptMarkersChange", [data], {
      timeoutMs,
    });
  }

  async function changeMany(owner: unknown, entries: unknown): Promise<void> {
    const key = owner as string;
    let table = diagnostics.get(key);
    if (!table) {
      table = new Map();
      diagnostics.set(key, table);
    }
    const affected = new Set<string>();
    for (const [uriComponents, markers] of (entries ?? []) as [
      unknown,
      unknown,
    ][]) {
      const path = decodePath(uriComponents);
      if (!isDocumentPath(path)) continue;
      affected.add(path);
      if (markers === undefined || markers === null) {
        table.delete(path);
        if (!markersFor(path).length) diagnosticUris.delete(path);
        continue;
      }
      table.set(path, { markers: Array.isArray(markers) ? markers : [] });
      diagnosticUris.set(path, uriComponents);
    }
    await echoDiagnostics([...affected]);
  }

  async function clearDiagnostics(owner: unknown): Promise<void> {
    const table = diagnostics.get(owner as string);
    if (!table) return;
    const affected = [...table.keys()];
    diagnostics.delete(owner as string);
    for (const path of affected) {
      if (!markersFor(path).length) diagnosticUris.delete(path);
    }
    await echoDiagnostics(affected);
  }

  const handlers: Record<string, MainThreadHandler> = {
    ...outputChannels.handlers,
    ...treeViews.handlers,
    "MainThreadCommands.$registerCommand": (id, extensionId) => {
      if (typeof id !== "string" || id === "") return undefined;
      const owner = asObject(extensionId)?.value ?? extensionId;
      commands.set(id, { extensionId: owner });
      notify(COMMANDS_REGISTER_METHOD, {
        id,
        extensionId: typeof owner === "string" ? owner : null,
      });
      return undefined;
    },
    "MainThreadCommands.$unregisterCommand": (id) => {
      if (typeof id !== "string" || !commands.delete(id)) return undefined;
      notify(COMMANDS_UNREGISTER_METHOD, { id });
      return undefined;
    },
    "MainThreadCommands.$fireCommandActivationEvent": () => undefined,
    "MainThreadCommands.$getCommands": () => [...commands.keys()],
    "MainThreadCommands.$executeCommand": (id, args) => {
      const commandId = id as string;
      return FEATURES[commandId]
        ? executeProviderCommand(commandId, args)
        : commands.has(commandId)
          ? runContributed(commandId, args)
          : undefined;
    },
    "MainThreadDiagnostics.$changeMany": (owner, entries) =>
      changeMany(owner, entries),
    "MainThreadDiagnostics.$clear": (owner) => clearDiagnostics(owner),
    "MainThreadStatusBar.$setEntry": (...args) => {
      notify(STATUS_BAR_SET_METHOD, statusEntry(args));
      return undefined;
    },
    "MainThreadStatusBar.$disposeEntry": (entryId) => {
      notify(STATUS_BAR_DISPOSE_METHOD, { entryId });
      return undefined;
    },
    "MainThreadStorage.$getValue": () => undefined,
    "MainThreadStorage.$setValue": () => undefined,
    "MainThreadWindow.$getInitialState": () => ({
      isFocused: true,
      isActive: true,
    }),
    "MainThreadSecretState.$getPassword": () => undefined,
    "MainThreadSecretState.$setPassword": () => undefined,
    "MainThreadSecretState.$deletePassword": () => undefined,
    "MainThreadExtensionService.$setPerformanceMarks": () => undefined,
    "MainThreadExtensionService.$getExtension": () => undefined,
    "MainThreadExtensionService.$onExtensionRuntimeError": (
      extensionId,
      error,
    ) => {
      log(
        `VS Code relay: extension ${asObject(extensionId)?.value ?? extensionId} failed at runtime: ${
          (error as Error | null)?.message ?? error
        }`,
      );
      return undefined;
    },
    "MainThreadExtensionService.$onExtensionActivationError": (
      extensionId,
      error,
    ) => {
      log(
        `VS Code relay: extension ${asObject(extensionId)?.value ?? extensionId} failed to activate: ${
          (error as Error | null)?.message ?? error
        }`,
      );
      return undefined;
    },
    "MainThreadErrors.$onUnexpectedError": (error) => {
      log(
        `VS Code relay: unexpected extension host error: ${(error as Error | null)?.message ?? error}`,
      );
      return undefined;
    },
    "MainThreadWorkspace.$checkExists": async (folders, includes) => {
      const patterns = ((includes ?? []) as unknown[]).map((pattern) =>
        globToRegExp(String(pattern)),
      );
      if (!patterns.length) return false;
      const budget = { visited: 0 };
      for (const folder of (folders ?? []) as unknown[]) {
        const record = asObject(folder);
        const folderRoot = record?.path ?? record?.fsPath;
        if (!folderRoot) continue;
        if (
          await containsPattern(folderRoot as string, "", 1, patterns, budget)
        )
          return true;
      }
      return false;
    },
  };

  return {
    providers,
    commands,
    unknown,
    root,
    outputChannels,
    treeViews,

    // A status item was activated in the bar: run its command in the exthost.
    // The internal command id/arguments came straight from `$setEntry`, so the
    // delegating command (for commands with arguments) resolves there too.
    activateStatusBar(command) {
      const record = asObject(command);
      if (!record || typeof record.id !== "string") return undefined;
      return runContributed(record.id, record.arguments);
    },

    // A tree item was activated: its command came from `$getChildren`, already
    // in the exthost's internal form, exactly like a status item's.
    activateTreeItem(command) {
      const record = asObject(command);
      if (!record || typeof record.id !== "string") return undefined;
      return runContributed(record.id, record.arguments);
    },

    // The editor asked for a command the extensions registered; an id the
    // exthost never registered is the caller's mistake, not a silent no-op.
    executeCommand(id, args) {
      if (typeof id !== "string" || !commands.has(id))
        throw new Error(`the command "${id}" is not registered`);
      return runContributed(id, args);
    },

    dispatch(nid, method, args) {
      const name = NAME_BY_NID[nid] ?? `nid${nid}`;
      const list = (args ?? []) as unknown[];
      if (name === "MainThreadLanguageFeatures") {
        if (REGISTER_METHODS.has(method)) {
          register(method, list[0], list[1]);
          return undefined;
        }
        if (method === "$unregister" || method.startsWith("$release")) {
          unregister(list[0]);
          return undefined;
        }
      }
      const handler = handlers[`${name}.${method}`];
      if (handler) return handler(...list);
      unknown.add(`${name}.${method}`);
      return undefined;
    },
  };
}
