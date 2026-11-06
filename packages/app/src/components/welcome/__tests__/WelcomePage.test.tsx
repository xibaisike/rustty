import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../server/endpoint", () => ({
  isServerAvailable: () => false,
}));

vi.mock("../../../server/actions", () => ({
  startServer: vi.fn(async () => ({ ok: true })),
}));

vi.mock("../../../settings/settingsIntents", () => ({
  requestSettingsOpen: vi.fn(),
}));

import { WelcomePage } from "../WelcomePage";

afterEach(() => cleanup());

describe("WelcomePage", () => {
  it("names the server as the first action when the shell is offline", () => {
    render(<WelcomePage />);

    expect(screen.getByTestId("server-offline")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start server" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Server settings" }),
    ).toBeTruthy();
    // The session form belongs to a live server; it must not render offline.
    expect(screen.queryByPlaceholderText("Session name (optional)")).toBeNull();
  });
});
