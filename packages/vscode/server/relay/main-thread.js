import { readdir } from "node:fs/promises";
import { join } from "node:path";

import { globToRegExp, matchesSelector } from "./glob.js";
import { markdownText } from "./markdown.js";
import { NAME_BY_NID, NID } from "./nids.js";
import { createOutputChannels } from "./output-channels.js";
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

const FEATURES = Object.freeze({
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

function wirePosition(value) {
  if (
    value &&
    typeof value.lineNumber === "number" &&
    typeof value.column === "number"
  )
    return { lineNumber: value.lineNumber, column: value.column };
  if (
    value &&
    typeof value.line === "number" &&
    typeof value.character === "number"
  )
    return { lineNumber: value.line + 1, column: value.character + 1 };
  return { lineNumber: 1, column: 1 };
}

function emptyResult(aggregate) {
  if (aggregate === "completion") return { suggestions: [], incomplete: false };
  if (aggregate === "first") return undefined;
  return [];
}

// The completion RPC answers with the short DTO the suggest model consumes,
// while the API command converter reads the long form.
function toCompletionItem(dto, defaultRanges) {
  const item = {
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

async function containsPattern(root, relative, depth, patterns, budget) {
  if (depth > MAX_DEPTH || budget.visited > MAX_ENTRIES) return false;
  let entries;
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

export const STATUS_BAR_SET_METHOD = "ttyx/statusBar/setEntry";
export const STATUS_BAR_DISPOSE_METHOD = "ttyx/statusBar/disposeEntry";
export const STATUS_BAR_ACTIVATE_METHOD = "ttyx/statusBar/activate";
export const COMMANDS_REGISTER_METHOD = "ttyx/commands/register";
export const COMMANDS_UNREGISTER_METHOD = "ttyx/commands/unregister";
export const COMMANDS_EXECUTE_METHOD = "ttyx/commands/execute";

// `color`/`backgroundColor` are a CSS color string or a ThemeColor.
function statusColor(value) {
  if (typeof value === "string") return value;
  return value?.id;
}

// `$setEntry` wire order (ExtHostStatusBarEntry.update): entryId, id,
// extensionId, name, text, tooltip, hasTooltipProvider, command, color,
// backgroundColor, isLeftAligned, priority, accessibilityInformation.
function statusEntry(args) {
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
  return {
    entryId,
    id,
    extensionId,
    name,
    text: typeof text === "string" ? text : "",
    tooltip: markdownText(tooltip),
    command: command
      ? {
          id: command.id,
          title: command.title,
          arguments: command.arguments,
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
}) {
  const providers = new Map();
  const commands = new Map();
  const diagnostics = new Map();
  const diagnosticUris = new Map();
  const unknown = new Set();
  const outputChannels = createOutputChannels({ notify });
  const treeViews = createTreeViews({
    rpc,
    notify,
    log,
    contributedViews,
    timeoutMs,
  });

  function register(method, handle, selector) {
    if (!providers.has(method)) providers.set(method, new Map());
    providers.get(method).set(handle, selector);
  }

  function unregister(handle) {
    for (const table of providers.values()) table.delete(handle);
  }

  function matchingHandles(method, candidate) {
    const table = providers.get(method);
    if (!table) return [];
    return [...table.entries()]
      .filter(([, selector]) => matchesSelector(selector, candidate))
      .map(([handle]) => handle);
  }

  async function provide(feature, handle, resource, position, extra) {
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
  function runContributed(id, args) {
    return rpc.call(
      NID.ExtHostCommands,
      "$executeContributedCommand",
      [id, ...(Array.isArray(args) ? args : [])],
      { timeoutMs },
    );
  }

  async function executeProviderCommand(id, args) {
    const feature = FEATURES[id];
    if (!feature) return undefined;
    const resource = toRemoteUri(args?.[0], authority);
    if (!resource) return emptyResult(feature.aggregate);
    const path = decodePath(resource);
    const candidate = {
      scheme: resource.scheme,
      path,
      languageId: mirror.languageIdOf(path) ?? "plaintext",
    };
    const handles = matchingHandles(feature.register, candidate);
    if (!handles.length) return emptyResult(feature.aggregate);
    const position = wirePosition(args?.[1]);
    const extra =
      feature.aggregate === "completion" || feature.aggregate === "first"
        ? typeof args?.[2] === "string"
          ? args[2]
          : undefined
        : (args?.[2] ?? { tabSize: 4, insertSpaces: true });

    const results = [];
    for (const handle of handles) {
      const result = await provide(feature, handle, resource, position, extra);
      results.push({ handle, result });
    }

    if (feature.aggregate === "completion") {
      const suggestions = [];
      let incomplete = false;
      for (const { handle, result } of results) {
        if (!result) continue;
        const items = Array.isArray(result.b) ? result.b : [];
        for (const dto of items)
          suggestions.push(toCompletionItem(dto, result.a));
        if (result.c) incomplete = true;
        if (result.x !== undefined) {
          await rpc
            .call(NID.ExtHostLanguageFeatures, "$releaseCompletionItems", [
              handle,
              result.x,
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
        if (result?.id !== undefined) {
          await rpc
            .call(NID.ExtHostLanguageFeatures, "$releaseSignatureHelp", [
              handle,
              result.id,
            ])
            .catch(() => {});
        }
      }
      return found?.result;
    }

    const flattened = [];
    for (const { result } of results) {
      if (Array.isArray(result)) flattened.push(...result);
      else if (result !== undefined && result !== null) flattened.push(result);
    }
    return flattened;
  }

  function markersFor(path) {
    const merged = [];
    for (const table of diagnostics.values()) {
      const entry = table.get(path);
      if (entry) merged.push(...entry.markers);
    }
    return merged;
  }

  async function echoDiagnostics(paths) {
    const data = [];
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

  async function changeMany(owner, entries) {
    if (!diagnostics.has(owner)) diagnostics.set(owner, new Map());
    const table = diagnostics.get(owner);
    const affected = new Set();
    for (const [uriComponents, markers] of entries ?? []) {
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

  async function clearDiagnostics(owner) {
    const table = diagnostics.get(owner);
    if (!table) return;
    const affected = [...table.keys()];
    diagnostics.delete(owner);
    for (const path of affected) {
      if (!markersFor(path).length) diagnosticUris.delete(path);
    }
    await echoDiagnostics(affected);
  }

  const handlers = {
    ...outputChannels.handlers,
    ...treeViews.handlers,
    "MainThreadCommands.$registerCommand": (id, extensionId) => {
      if (typeof id !== "string" || id === "") return undefined;
      const owner = extensionId?.value ?? extensionId;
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
    "MainThreadCommands.$executeCommand": (id, args) =>
      FEATURES[id]
        ? executeProviderCommand(id, args)
        : commands.has(id)
          ? runContributed(id, args)
          : undefined,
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
        `VS Code relay: extension ${extensionId?.value ?? extensionId} failed at runtime: ${
          error?.message ?? error
        }`,
      );
      return undefined;
    },
    "MainThreadExtensionService.$onExtensionActivationError": (
      extensionId,
      error,
    ) => {
      log(
        `VS Code relay: extension ${extensionId?.value ?? extensionId} failed to activate: ${
          error?.message ?? error
        }`,
      );
      return undefined;
    },
    "MainThreadErrors.$onUnexpectedError": (error) => {
      log(
        `VS Code relay: unexpected extension host error: ${error?.message ?? error}`,
      );
      return undefined;
    },
    "MainThreadWorkspace.$checkExists": async (folders, includes) => {
      const patterns = (includes ?? []).map((pattern) =>
        globToRegExp(String(pattern)),
      );
      if (!patterns.length) return false;
      const budget = { visited: 0 };
      for (const folder of folders ?? []) {
        const folderRoot = folder?.path ?? folder?.fsPath;
        if (!folderRoot) continue;
        if (await containsPattern(folderRoot, "", 1, patterns, budget))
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
      if (!command || typeof command.id !== "string") return undefined;
      return runContributed(command.id, command.arguments);
    },

    // A tree item was activated: its command came from `$getChildren`, already
    // in the exthost's internal form, exactly like a status item's.
    activateTreeItem(command) {
      if (!command || typeof command.id !== "string") return undefined;
      return runContributed(command.id, command.arguments);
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
      if (name === "MainThreadLanguageFeatures") {
        if (REGISTER_METHODS.has(method)) {
          register(method, args?.[0], args?.[1]);
          return undefined;
        }
        if (method === "$unregister" || method.startsWith("$release")) {
          unregister(args?.[0]);
          return undefined;
        }
      }
      const handler = handlers[`${name}.${method}`];
      if (handler) return handler(...(args ?? []));
      unknown.add(`${name}.${method}`);
      return undefined;
    },
  };
}
