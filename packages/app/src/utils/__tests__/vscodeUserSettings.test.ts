import { afterEach, describe, expect, it, vi } from "vitest";
import { FileApiError, FileConflictError } from "../fileApi";
import {
  configureVscodeUserSettings,
  fetchVscodeUserSettings,
  notifyVscodeUserSettingsChanged,
  saveVscodeUserSettings,
  subscribeVscodeUserSettingsChanged,
} from "../vscodeUserSettings";

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const settingsFile = {
  path: "/srv/data/User/settings.json",
  content: "{}\\n",
  encoding: "utf-8",
  size: 3,
  mtime: "",
  etag: "v1",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the VS Code user settings client", () => {
  it("fetches the settings file", async () => {
    const fetchMock = vi.fn(async () => json(settingsFile));
    vi.stubGlobal("fetch", fetchMock);

    expect(await fetchVscodeUserSettings()).toEqual(settingsFile);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/vscode\/user-settings$/),
      expect.objectContaining({ signal: undefined }),
    );
  });

  it("saves the settings file against its etag", async () => {
    const fetchMock = vi.fn(async () =>
      json({ path: settingsFile.path, size: 4, mtime: "", etag: "v2" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(await saveVscodeUserSettings("{}\n", "v1")).toEqual({
      path: settingsFile.path,
      size: 4,
      mtime: "",
      etag: "v2",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/vscode\/user-settings$/),
      expect.objectContaining({
        method: "PUT",
        headers: expect.objectContaining({ "If-Match": "v1" }),
        body: "{}\n",
      }),
    );
  });

  it("merges contributed settings and notifies open editors", async () => {
    const fetchMock = vi.fn(async () => json(settingsFile));
    vi.stubGlobal("fetch", fetchMock);
    const listener = vi.fn();
    const unsubscribe = subscribeVscodeUserSettingsChanged(listener);

    await configureVscodeUserSettings({ "acme.ui.theme": "dark" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toMatch(/\/api\/vscode\/user-settings\/configure$/);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      settings: { "acme.ui.theme": "dark" },
    });

    notifyVscodeUserSettingsChanged();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    notifyVscodeUserSettingsChanged();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("reports a conflict as a conflicted file and other refusals as API errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          json(
            {
              error: "file_changed",
              message: "changed since read",
              path: settingsFile.path,
            },
            409,
          ),
        )
        .mockResolvedValueOnce(
          json(
            {
              error: "bad_request",
              message: "not valid JSON",
              path: settingsFile.path,
            },
            400,
          ),
        ),
    );

    await expect(saveVscodeUserSettings("{}\n", "v1")).rejects.toBeInstanceOf(
      FileConflictError,
    );
    const error = await configureVscodeUserSettings({}).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(FileApiError);
    expect((error as Error).message).toBe("not valid JSON");
  });
});
