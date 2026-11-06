import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetAgentsForTests,
  getAgentsState,
} from "../../../../../agents/store";
import { __resetDirtySourcesForTests } from "../../../../../settings/dirty";
import { AgentsSection } from "../AgentsSection";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const listing = {
  engines: [
    {
      name: "claude",
      cmd: "claude",
      args: ["--print"],
      promptVia: "stdin",
      resumeFlag: [],
      envNames: ["ANTHROPIC_API_KEY", "EXTRA"],
      envSet: { ANTHROPIC_API_KEY: true, EXTRA: false },
      models: ["opus", "sonnet"],
      baseUrl: null,
      apiKeyEnv: "ANTHROPIC_API_KEY",
      apiKeySet: true,
    },
  ],
};

beforeEach(() => {
  window.localStorage.clear();
  __resetAgentsForTests();
  __resetDirtySourcesForTests();
  vi.unstubAllGlobals();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubFetch() {
  return vi.fn((_url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      return Promise.resolve(jsonResponse({ engines: listing.engines }));
    }
    return Promise.resolve(jsonResponse(listing));
  });
}

describe("AgentsSection", () => {
  it("shows each engine with its models and key presence", async () => {
    const fetchMock = stubFetch();
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentsSection />);

    const name = await screen.findByLabelText("Name");
    expect((name as HTMLInputElement).value).toBe("claude");
    expect((screen.getByLabelText(/Models/) as HTMLInputElement).value).toBe(
      "opus, sonnet",
    );
    // Presence only: the variable name plus set/unset, never the value.
    expect(
      (screen.getByLabelText("API key variable") as HTMLInputElement).value,
    ).toBe("ANTHROPIC_API_KEY");
    expect(screen.getByText("set")).toBeTruthy();
    expect(screen.getByText("unset")).toBeTruthy();
    expect(
      screen.queryByDisplayValue("${secret:ANTHROPIC_API_KEY}"),
    ).toBeNull();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/agent/engines");
  });

  it("marks the draft dirty while editing and saves on demand", async () => {
    vi.stubGlobal("fetch", stubFetch());
    render(<AgentsSection />);
    const command = (await screen.findByLabelText(
      "Command",
    )) as HTMLInputElement;

    expect(screen.queryByTestId("agents-dirty")).toBeNull();
    fireEvent.change(command, { target: { value: "claude-next" } });
    expect(screen.getByTestId("agents-dirty")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(getAgentsState().saving).toBe(false));
    await waitFor(() =>
      expect(screen.queryByTestId("agents-dirty")).toBeNull(),
    );
  });

  it("keeps the draft and shows the message when saving is rejected", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        if (init?.method === "PUT") {
          return Promise.resolve(
            jsonResponse(
              {
                error: "invalid_engines",
                message: "Engine settings were rejected.",
                fields: [
                  {
                    field: "engines.claude.cmd",
                    message: "A command is required.",
                  },
                ],
              },
              400,
            ),
          );
        }
        return Promise.resolve(jsonResponse(listing));
      }),
    );
    render(<AgentsSection />);
    const command = (await screen.findByLabelText(
      "Command",
    )) as HTMLInputElement;
    fireEvent.change(command, { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // The field error appears inline and again in the summary line.
    expect(
      (await screen.findAllByText("A command is required.")).length,
    ).toBeGreaterThan(0);
    expect((screen.getByLabelText("Command") as HTMLInputElement).value).toBe(
      " ",
    );
    expect(screen.getByTestId("agents-dirty")).toBeTruthy();
  });

  it("reports a server without an engines config as read-only", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse({ engines: [] }))),
    );
    render(<AgentsSection />);
    expect(
      await screen.findByText("This server has no engines configured yet."),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Add engine" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("discards edits with Cancel", async () => {
    vi.stubGlobal("fetch", stubFetch());
    render(<AgentsSection />);
    const command = (await screen.findByLabelText(
      "Command",
    )) as HTMLInputElement;
    fireEvent.change(command, { target: { value: "changed" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect((screen.getByLabelText("Command") as HTMLInputElement).value).toBe(
      "claude",
    );
    expect(screen.queryByTestId("agents-dirty")).toBeNull();
  });
});
