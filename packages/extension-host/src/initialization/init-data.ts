import { asObject } from "@ttyx/vscode-protocol";
import type { UriComponents } from "../uri.js";
import type { WorkspaceData } from "./workspace.js";

/** The UI kinds the runtime reports through `vscode.env.uiKind`. */
export const UiKind = { Desktop: 1, Web: 2 } as const;

export interface HostEnvironment {
  readonly appName: string;
  readonly appHost: string;
  readonly appLanguage: string;
  readonly appUriScheme: string;
  readonly appRoot?: UriComponents;
  readonly globalStorageHome?: UriComponents;
  readonly workspaceStorageHome?: UriComponents;
  readonly extensionDevelopmentLocationURI?: readonly UriComponents[];
  readonly extensionTestsLocationURI?: UriComponents;
  readonly extensionLogLevel?: number;
  readonly isExtensionTelemetryLoggingOnly?: boolean;
  readonly isSessionsWindow?: boolean;
  readonly useHostProxy?: boolean;
}

export interface TelemetryInfo {
  readonly machineId: string;
  readonly sessionId: string;
  readonly sqmId: string;
  readonly devDeviceId: string;
  readonly firstSessionDate: string;
}

export interface RemoteData {
  readonly authority: string;
  readonly isRemote: boolean;
  readonly connectionData: unknown;
}

export interface InitDataInput {
  readonly workspace: WorkspaceData;
  /** Extension descriptions exactly as the local runtime's scan produced them. */
  readonly extensions: readonly unknown[];
  readonly uiKind: number;
  readonly version: string;
  readonly remote: {
    readonly authority: string;
    readonly isRemote?: boolean;
    readonly connectionData?: unknown;
  };
  readonly environment: HostEnvironment;
  readonly logsLocation: UriComponents;
  readonly nlsBaseUrl?: UriComponents;
  readonly commit?: string;
  readonly quality?: string;
  readonly date?: string;
  readonly logLevel?: number;
  readonly loggers?: readonly unknown[];
  readonly autoStart?: boolean;
  readonly consoleForward?: {
    readonly includeStack: boolean;
    readonly logNative: boolean;
  };
  readonly telemetryInfo?: Partial<TelemetryInfo>;
}

export interface InitDataEnvironment extends HostEnvironment {
  readonly isExtensionTelemetryLoggingOnly: boolean;
  readonly isSessionsWindow: boolean;
  readonly useHostProxy: boolean;
}

/** The payload both extension-host kinds parse out of their first message. */
export interface InitData {
  readonly autoStart: boolean;
  readonly version: string;
  readonly quality: string;
  readonly commit?: string;
  readonly date: string;
  readonly uiKind: number;
  readonly logLevel: number;
  readonly loggers: readonly unknown[];
  readonly logsLocation: UriComponents;
  readonly nlsBaseUrl?: UriComponents;
  readonly consoleForward: {
    readonly includeStack: boolean;
    readonly logNative: boolean;
  };
  readonly remote: RemoteData;
  readonly telemetryInfo: TelemetryInfo;
  readonly environment: InitDataEnvironment;
  readonly extensions: {
    readonly allExtensions: unknown[];
    readonly activationEvents: Record<string, unknown[]>;
    readonly myExtensions: string[];
  };
  readonly workspace: WorkspaceData;
}

function extensionId(extension: unknown): string | undefined {
  const record = asObject(extension);
  const identifier = record?.identifier;
  if (typeof identifier === "string") return identifier;
  const value = asObject(identifier)?.value ?? record?.id;
  return typeof value === "string" ? value : undefined;
}

export function authorInitData(input: InitDataInput): InitData {
  const activationEvents: Record<string, unknown[]> = {};
  const myExtensions: string[] = [];
  for (const extension of input.extensions) {
    const id = extensionId(extension);
    if (!id) continue;
    const declared = asObject(extension)?.activationEvents;
    activationEvents[id.toLowerCase()] = Array.isArray(declared)
      ? declared
      : [];
    myExtensions.push(id);
  }

  return {
    autoStart: input.autoStart ?? true,
    version: input.version,
    quality: input.quality ?? "stable",
    commit: input.commit,
    date: input.date ?? new Date().toISOString(),
    uiKind: input.uiKind,
    logLevel: input.logLevel ?? 3,
    loggers: [...(input.loggers ?? [])],
    logsLocation: input.logsLocation,
    nlsBaseUrl: input.nlsBaseUrl,
    consoleForward: input.consoleForward ?? {
      includeStack: false,
      logNative: false,
    },
    remote: {
      authority: input.remote.authority,
      isRemote: input.remote.isRemote ?? true,
      connectionData: input.remote.connectionData ?? null,
    },
    telemetryInfo: {
      machineId: "ttyx",
      sessionId: "ttyx-extension-host",
      sqmId: "ttyx",
      devDeviceId: "ttyx",
      firstSessionDate: new Date().toISOString(),
      ...input.telemetryInfo,
    },
    environment: {
      appName: input.environment.appName,
      appHost: input.environment.appHost,
      appLanguage: input.environment.appLanguage,
      appUriScheme: input.environment.appUriScheme,
      appRoot: input.environment.appRoot,
      globalStorageHome: input.environment.globalStorageHome,
      workspaceStorageHome: input.environment.workspaceStorageHome,
      extensionDevelopmentLocationURI:
        input.environment.extensionDevelopmentLocationURI,
      extensionTestsLocationURI: input.environment.extensionTestsLocationURI,
      extensionLogLevel: input.environment.extensionLogLevel,
      isExtensionTelemetryLoggingOnly:
        input.environment.isExtensionTelemetryLoggingOnly ?? false,
      isSessionsWindow: input.environment.isSessionsWindow ?? false,
      useHostProxy: input.environment.useHostProxy ?? false,
    },
    // The runtime sorts and rewrites the descriptions it is handed, so it gets
    // its own array.
    extensions: {
      allExtensions: [...input.extensions],
      activationEvents,
      myExtensions,
    },
    workspace: input.workspace,
  };
}
