import { NID, type Rpc } from "@ttyx/vscode-protocol";
import { describe, expect, it } from "vitest";
import {
  authorConfigurationInit,
  authorDocumentsDelta,
  authorInitData,
  authorWorkspaceData,
  configurationModel,
  contributedDefaults,
  emptyConfigurationModel,
  initializeExtensionHost,
  PerformanceMarks,
  performanceMarksHandler,
  UiKind,
  WorkbenchMode,
} from "../src/initialization/index.js";
import {
  createServiceDispatch,
  ServiceRegistry,
} from "../src/services/registry.js";
import { UnimplementedCalls } from "../src/services/unimplemented.js";
import { createUnsupportedPolicy } from "../src/services/unsupported.js";

const remoteUri = (path: string) => ({
  $mid: 1 as const,
  scheme: "vscode-remote",
  authority: "ttyx",
  path,
  query: "",
  fragment: "",
});

const folderUri = remoteUri("/work");
const documentUri = remoteUri("/work/src/index.ts");

/** A description shaped the way the local runtime's scan emits one. */
const scannedExtension = {
  identifier: { value: "vscodevim.vim", _lower: "vscodevim.vim" },
  name: "vim",
  publisher: "vscodevim",
  version: "1.27.2",
  engines: { vscode: "^1.100.0" },
  extensionLocation: remoteUri("/extensions/vscodevim.vim-1.27.2"),
  extensionKind: ["ui"],
  main: "./out/extension.js",
  browser: "./dist/browser.js",
  activationEvents: ["onStartupFinished", "onCommand:vim.showQuickPick"],
  contributes: {
    commands: [{ command: "vim.showQuickPick", title: "Show Quick Pick" }],
    configuration: {
      properties: {
        "vim.useSystemClipboard": { type: "boolean", default: true },
      },
    },
  },
  isBuiltin: false,
  capabilities: { untrustedWorkspaces: { supported: true } },
};

const workspace = authorWorkspaceData({
  id: "workspace-id",
  name: "work",
  folders: [{ uri: folderUri, name: "work", index: 0 }],
});

describe("initialization data", () => {
  it("authors the payload the bundles read out of their first message", () => {
    const extensions = [scannedExtension];
    const initData = authorInitData({
      workspace,
      extensions,
      uiKind: UiKind.Web,
      version: "1.151.0",
      commit: "abc123",
      remote: { authority: "ttyx" },
      environment: {
        appName: "ttyx",
        appHost: "web",
        appLanguage: "en",
        appUriScheme: "vscode",
        appRoot: remoteUri("/app"),
        globalStorageHome: remoteUri("/global"),
        workspaceStorageHome: remoteUri("/workspace"),
      },
      logsLocation: remoteUri("/logs"),
      nlsBaseUrl: remoteUri("/nls"),
      telemetryInfo: { machineId: "machine" },
    });

    expect(initData).toMatchObject({
      autoStart: true,
      version: "1.151.0",
      quality: "stable",
      commit: "abc123",
      uiKind: UiKind.Web,
      logLevel: 3,
      loggers: [],
      logsLocation: remoteUri("/logs"),
      nlsBaseUrl: remoteUri("/nls"),
      consoleForward: { includeStack: false, logNative: false },
      remote: { authority: "ttyx", isRemote: true, connectionData: null },
      workspace: {
        id: "workspace-id",
        name: "work",
        folders: [{ uri: folderUri, name: "work", index: 0 }],
        configuration: null,
        transient: false,
        isUntitled: false,
        mode: WorkbenchMode.Editor,
      },
    });
    expect(typeof initData.date).toBe("string");
    expect(initData.telemetryInfo).toMatchObject({
      machineId: "machine",
      sessionId: "ttyx-extension-host",
    });
    expect(initData.environment).toEqual({
      appName: "ttyx",
      appHost: "web",
      appLanguage: "en",
      appUriScheme: "vscode",
      appRoot: remoteUri("/app"),
      globalStorageHome: remoteUri("/global"),
      workspaceStorageHome: remoteUri("/workspace"),
      extensionDevelopmentLocationURI: undefined,
      extensionTestsLocationURI: undefined,
      extensionLogLevel: undefined,
      isExtensionTelemetryLoggingOnly: false,
      isSessionsWindow: false,
      useHostProxy: false,
    });
  });

  it("carries the scanned extension descriptions the bundles read", () => {
    const extensions = [scannedExtension];
    const { extensions: authored } = authorInitData({
      workspace,
      extensions,
      uiKind: UiKind.Web,
      version: "1.151.0",
      remote: { authority: "ttyx" },
      environment: {
        appName: "ttyx",
        appHost: "web",
        appLanguage: "en",
        appUriScheme: "vscode",
      },
      logsLocation: remoteUri("/logs"),
    });

    expect(authored.allExtensions).toEqual([scannedExtension]);
    const [description] = authored.allExtensions as [typeof scannedExtension];
    expect(description.identifier).toEqual({
      value: "vscodevim.vim",
      _lower: "vscodevim.vim",
    });
    expect(description.extensionLocation).toEqual(
      remoteUri("/extensions/vscodevim.vim-1.27.2"),
    );
    expect(description.activationEvents).toEqual([
      "onStartupFinished",
      "onCommand:vim.showQuickPick",
    ]);
    expect(description.contributes).toEqual(scannedExtension.contributes);
    expect(authored.activationEvents).toEqual({
      "vscodevim.vim": scannedExtension.activationEvents,
    });
    expect(authored.myExtensions).toEqual(["vscodevim.vim"]);
    // The runtime sorts and rewrites what it is handed, so it owns the array.
    expect(authored.allExtensions).not.toBe(extensions);
    expect(() => authored.allExtensions.sort()).not.toThrow();
  });

  it("activates an extension for the commands it contributes", () => {
    const { extensions: authored } = authorInitData({
      workspace,
      extensions: [
        {
          identifier: { value: "acme.paths" },
          main: "./out/extension.js",
          activationEvents: [],
          contributes: {
            commands: [
              { command: "acme.copy", title: "Copy" },
              { command: "acme.copy.icon.files", title: "Copy" },
              { title: "No command at all" },
            ],
          },
        },
      ],
      uiKind: UiKind.Web,
      version: "1.151.0",
      remote: { authority: "ttyx" },
      environment: {
        appName: "ttyx",
        appHost: "web",
        appLanguage: "en",
        appUriScheme: "vscode",
      },
      logsLocation: remoteUri("/logs"),
    });

    expect(authored.activationEvents).toEqual({
      "acme.paths": ["onCommand:acme.copy", "onCommand:acme.copy.icon.files"],
    });
  });

  it("authors the workspace the initialize call is handed", () => {
    expect(workspace).toEqual({
      id: "workspace-id",
      name: "work",
      folders: [{ uri: folderUri, name: "work", index: 0 }],
      configuration: null,
      transient: false,
      isUntitled: false,
      mode: WorkbenchMode.Editor,
    });
    expect(
      authorWorkspaceData({
        id: "empty",
        name: "empty",
        mode: WorkbenchMode.Agents,
      }),
    ).toEqual({
      id: "empty",
      name: "empty",
      folders: [],
      configuration: null,
      transient: false,
      isUntitled: false,
      mode: WorkbenchMode.Agents,
    });
  });

  it("authors the configuration model the extension host parses", () => {
    expect(
      configurationModel({
        "editor.tabSize": 2,
        "[typescript]": { "editor.tabSize": 4 },
      }),
    ).toEqual({
      contents: {
        editor: { tabSize: 2 },
        "[typescript]": { "editor.tabSize": 4 },
      },
      keys: ["editor.tabSize", "[typescript]"],
      overrides: [
        {
          identifiers: ["typescript"],
          keys: ["editor.tabSize"],
          contents: { editor: { tabSize: 4 } },
        },
      ],
      raw: undefined,
    });

    expect(contributedDefaults([scannedExtension])).toEqual({
      "vim.useSystemClipboard": true,
    });

    const empty = emptyConfigurationModel();
    const init = authorConfigurationInit({
      defaults: contributedDefaults([scannedExtension]),
      userRemote: { "editor.tabSize": 2 },
      folders: [{ uri: folderUri }],
      configurationScopes: [["editor.tabSize", 2]],
    });

    expect(init.defaults.contents).toEqual({
      vim: { useSystemClipboard: true },
    });
    expect(init.userRemote.contents).toEqual({ editor: { tabSize: 2 } });
    expect(init.policy).toEqual(empty);
    expect(init.application).toEqual(empty);
    expect(init.userLocal).toEqual(empty);
    expect(init.workspace).toEqual(empty);
    expect(init.folders).toEqual([[folderUri, empty]]);
    expect(init.configurationScopes).toEqual([["editor.tabSize", 2]]);
  });

  it("authors the opening document and editor set", () => {
    const selection = {
      selectionStartLineNumber: 1,
      selectionStartColumn: 1,
      positionLineNumber: 1,
      positionColumn: 5,
    };
    const visibleRange = {
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 1,
      endColumn: 13,
    };

    expect(
      authorDocumentsDelta({
        documents: [
          {
            uri: documentUri,
            lines: ["const a = 1;", ""],
            eol: "\n",
            versionId: 3,
            languageId: "typescript",
            isDirty: true,
            encoding: "utf8",
          },
        ],
        editors: [
          {
            id: "editor-1",
            documentUri,
            selections: [selection],
            options: { tabSize: 2, insertSpaces: true },
            visibleRanges: [visibleRange],
            editorPosition: 1,
          },
        ],
        activeEditorId: "editor-1",
      }),
    ).toEqual({
      addedDocuments: [
        {
          uri: documentUri,
          lines: ["const a = 1;", ""],
          EOL: "\n",
          versionId: 3,
          languageId: "typescript",
          isDirty: true,
          encoding: "utf8",
          isReadonly: false,
        },
      ],
      addedEditors: [
        {
          id: "editor-1",
          documentUri,
          selections: [selection],
          options: { tabSize: 2, insertSpaces: true },
          visibleRanges: [visibleRange],
          editorPosition: 1,
        },
      ],
      newActiveEditor: "editor-1",
    });

    expect(authorDocumentsDelta({ documents: [] })).toEqual({
      addedDocuments: [],
      addedEditors: [],
      newActiveEditor: null,
    });

    expect(() =>
      authorDocumentsDelta({
        documents: [],
        editors: [
          {
            id: "editor-1",
            documentUri,
            selections: [],
            options: {},
            visibleRanges: [],
          },
        ],
      }),
    ).toThrow(/editor-1/);
  });

  it("hands the extension host the configuration and the workspace activation reads", async () => {
    const made: { nid: number; method: string; args: unknown }[] = [];
    const rpc = {
      call: (nid: number, method: string, args: unknown) => {
        made.push({ nid, method, args });
        return Promise.resolve(undefined);
      },
    } as unknown as Rpc;
    const configuration = authorConfigurationInit({
      defaults: contributedDefaults([scannedExtension]),
      folders: [{ uri: folderUri }],
    });

    await initializeExtensionHost({ rpc, workspace, configuration });

    expect(made).toEqual([
      {
        nid: NID.ExtHostConfiguration,
        method: "$initializeConfiguration",
        args: [configuration],
      },
      {
        nid: NID.ExtHostWorkspace,
        method: "$initializeWorkspace",
        args: [workspace, WorkbenchMode.Editor, true],
      },
    ]);

    await initializeExtensionHost({
      rpc,
      workspace,
      configuration,
      trusted: false,
    });

    expect(made[3].args).toEqual([workspace, WorkbenchMode.Editor, false]);
  });

  it("records the performance marks the extension host reports", () => {
    const registry = new ServiceRegistry();
    const marks = new PerformanceMarks();
    registry.implement("MainThreadExtensionService", {
      $setPerformanceMarks: performanceMarksHandler(marks),
    });
    const calls = new UnimplementedCalls();
    const dispatch = createServiceDispatch(
      registry,
      createUnsupportedPolicy(calls),
    );

    expect(
      dispatch(NID.MainThreadExtensionService, "$setPerformanceMarks", [
        [{ name: "code/extHost/ready", startTime: 12 }],
      ]),
    ).toBeUndefined();

    expect(marks.list()).toEqual([
      { name: "code/extHost/ready", startTime: 12 },
    ]);
    expect(calls.unsupported()).toEqual([]);
    expect(calls.drift()).toEqual([]);
  });
});
