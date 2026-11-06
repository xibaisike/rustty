import type { GlobalDevMode } from "./utils/devMode";

declare global {
  interface Window {
    __dev_models: GlobalDevMode;
  }
}
