import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  addRoutingRule,
  resetFileRouting,
  setDefaultOpenArea,
  updateRoutingRule,
} from "../../files/store";
import { VSCODE_USER_SETTINGS_PATH } from "../../utils/vscodeUserSettings";
import { openSurface } from "../controller/SurfaceZonesController";
import { openFile } from "../fileActions";
import { openVimFile } from "../sessionActions";

vi.mock("../controller/SurfaceZonesController", () => ({
  openSurface: vi.fn(),
}));

vi.mock("../sessionActions", () => ({
  openVimFile: vi.fn(),
}));

describe("openFile routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFileRouting();
    localStorage.clear();
  });

  test("an unmatched file opens Monaco in the configured default area", () => {
    setDefaultOpenArea("bottom");
    openFile("src/main.ts");
    expect(openSurface).toHaveBeenCalledWith("editor", "src/main.ts", {
      home: "bottom",
    });
    expect(openVimFile).not.toHaveBeenCalled();
  });

  test("the floating zone can be the configured default area", () => {
    setDefaultOpenArea("float");
    openFile("src/main.ts");
    expect(openSurface).toHaveBeenCalledWith("editor", "src/main.ts", {
      home: "float",
    });
  });

  test("an explicit home beats the configured area", () => {
    setDefaultOpenArea("right");
    openFile("src/main.ts", { home: "center" });
    expect(openSurface).toHaveBeenCalledWith("editor", "src/main.ts", {
      home: "center",
    });
  });

  test("a notebook rule opens the notebook surface", () => {
    addRoutingRule("md", "notebook");
    openFile("docs/notes.md");
    expect(openSurface).toHaveBeenCalledWith("notebook", "docs/notes.md", {
      home: "center",
    });
  });

  test("a vim rule creates a session instead of a Monaco tab", () => {
    addRoutingRule("py", "vim");
    openFile("src/tool.py", { home: "bottom" });
    expect(openVimFile).toHaveBeenCalledWith("src/tool.py", "bottom");
    expect(openSurface).not.toHaveBeenCalled();
  });

  test("the VS Code user settings file always opens in the in-page editor", () => {
    addRoutingRule("json", "vim");
    openFile(VSCODE_USER_SETTINGS_PATH, { home: "bottom" });
    expect(openSurface).toHaveBeenCalledWith(
      "editor",
      VSCODE_USER_SETTINGS_PATH,
      {
        home: "bottom",
      },
    );
    expect(openVimFile).not.toHaveBeenCalled();
  });

  test("a rule change affects the next activation, not this one", () => {
    addRoutingRule("py", "monaco");
    openFile("src/tool.py");
    expect(openSurface).toHaveBeenLastCalledWith("editor", "src/tool.py", {
      home: "center",
    });

    updateRoutingRule("py", "notebook");
    openFile("src/tool.py");
    expect(openSurface).toHaveBeenLastCalledWith("notebook", "src/tool.py", {
      home: "center",
    });
  });
});
