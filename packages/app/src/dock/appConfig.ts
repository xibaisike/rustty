import type { ITerminalOptions } from "@xterm/xterm";
import type { ClientOptions, FlowControl } from "../components/terminal/xterm";

export interface AppConfig {
  wsBase: string;
  tokenUrl: string;
  clientOptions: ClientOptions;
  termOptions: ITerminalOptions;
  flowControl: FlowControl;
}

let _config: AppConfig | null = null;

export function setAppConfig(config: AppConfig): void {
  _config = config;
}

export function getAppConfig(): AppConfig {
  if (!_config) throw new Error("[ttyd] AppConfig not initialized");
  return _config;
}
