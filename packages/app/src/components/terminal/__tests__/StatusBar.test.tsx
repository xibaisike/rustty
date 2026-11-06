import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { StatusBar } from "../StatusBar";
import type { StatusBarState } from "../xterm/addons/statusBar";

describe("StatusBar session metadata surfaces", () => {
  test("renders the server-delivered cwd, branch, and commit", () => {
    const state: StatusBarState = {
      cwd: "/workspace/project",
      gitBranch: "feature-x",
      gitCommit: "0123456789abcdef",
    };
    const html = renderToStaticMarkup(<StatusBar state={state} />);
    expect(html).toContain("/workspace/project");
    expect(html).toContain("feature-x");
    expect(html).toContain("@ 0123456");
  });

  test("hides the git surface when branch is unknown", () => {
    const html = renderToStaticMarkup(
      <StatusBar state={{ cwd: "/workspace/project" }} />,
    );
    expect(html).toContain("/workspace/project");
    expect(html).not.toContain("@");
  });

  test("renders an empty bar when nothing is known", () => {
    const html = renderToStaticMarkup(<StatusBar state={{}} />);
    expect(html).toContain("status-bar");
    expect(html).not.toContain("git");
  });
});
