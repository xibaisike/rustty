import log, { LogLevelDesc } from "loglevel";
import { Env } from "./env";

export namespace Log {
  export const console = log.getLogger("xterm");

  console.setDefaultLevel(setLogLevel(Env.logLevel));

  function setLogLevel(level: "trace" | "info" | "debug" | "error" | "warn") {
    return level.toUpperCase() as LogLevelDesc;
  }
}
