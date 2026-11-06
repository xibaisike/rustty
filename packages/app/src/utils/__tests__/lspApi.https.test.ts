// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://ttyx.example/proxy/" }
import { describe, expect, test } from "vitest";

import { lspSocketUrl } from "../lspApi";

/**
 * The page is served under https behind a reverse proxy, so the socket must
 * upgrade to wss and keep the proxy mount in the route.
 */
describe("lspSocketUrl under https with a base path", () => {
  test("derives wss from the page location and keeps the mount path", () => {
    expect(lspSocketUrl("rust-analyzer", "src/main.rs")).toBe(
      "wss://ttyx.example/proxy/ws/lsp?preset=rust-analyzer&path=src%2Fmain.rs",
    );
  });
});
