// Terminal seam barrel (WP3): the PTY transport interface + the
// development mock. The app-side binding to the ttyx server's session
// channel lands in a later slice as another PtyTransport implementation.

export { LocalEchoPty, localEchoPtyFactory } from "./LocalEchoPty";
export type {
  PtyExit,
  PtyTransport,
  PtyTransportFactory,
} from "./PtyTransport";
