import { isTauri } from "./tauri";

const searchParams = new URLSearchParams(window.location.search);

export namespace Env {
  export enum APP_MODE {
    Solo = "solo",
    Session = "session",
    Desktop = "desktop",
  }
  // The bundled shell always runs the desktop layout, even if Tauri drops the
  // window URL's query string; a browser keeps the query-driven mode.
  export const mode = isTauri()
    ? APP_MODE.Desktop
    : searchParams.get("mode") === APP_MODE.Solo
      ? APP_MODE.Solo
      : searchParams.get("mode") === APP_MODE.Desktop
        ? APP_MODE.Desktop
        : APP_MODE.Session;
  export const logLevel = (searchParams.get("log") || "error") as "error";
  /** The bundled Tauri shell appends `shell=tauri` to its window URL. */
  export const isTauriShell =
    isTauri() || searchParams.get("shell") === "tauri";
}
