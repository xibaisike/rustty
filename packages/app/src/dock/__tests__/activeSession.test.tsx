import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { useActiveSession } from "../controller/ActiveSessionController";

function Probe() {
  const {
    activeSessionId,
    cwdBySession,
    activateSession,
    publishCwd,
    deleteSession,
  } = useActiveSession();
  return (
    <>
      <span data-testid="active">{activeSessionId ?? "none"}</span>
      <span data-testid="cwd-a">{cwdBySession.get("a") ?? "none"}</span>
      <button onClick={() => activateSession("a")}>activate a</button>
      <button onClick={() => activateSession("b")}>activate b</button>
      <button onClick={() => publishCwd("a", "/workspace/a")}>cwd a</button>
      <button onClick={() => publishCwd("b", "/workspace/b")}>cwd b</button>
      <button onClick={() => deleteSession("b")}>delete b</button>
    </>
  );
}

afterEach(cleanup);

test("retains inactive cwd without changing active navigation state", () => {
  render(<Probe />);
  fireEvent.click(screen.getByRole("button", { name: "activate a" }));
  fireEvent.click(screen.getByRole("button", { name: "cwd a" }));
  fireEvent.click(screen.getByRole("button", { name: "activate b" }));
  fireEvent.click(screen.getByRole("button", { name: "cwd a" }));

  expect(screen.getByTestId("active").textContent).toBe("b");
  expect(screen.getByTestId("cwd-a").textContent).toBe("/workspace/a");
});

test("deleting the active session clears active navigation state", () => {
  render(<Probe />);
  fireEvent.click(screen.getByRole("button", { name: "activate b" }));
  fireEvent.click(screen.getByRole("button", { name: "delete b" }));

  expect(screen.getByTestId("active").textContent).toBe("none");
});

test("server session metadata replaces a stale client-detected cwd", () => {
  function ServerFrameProbe({ cwd }: { cwd: string }) {
    const { publishCwd } = useActiveSession();
    return (
      <button onClick={() => publishCwd("a", cwd)}>deliver server frame</button>
    );
  }

  render(
    <>
      <Probe />
      <ServerFrameProbe cwd="/server/workspace/project" />
    </>,
  );
  // A stale client-detected cwd lands first (e.g. left over from a previous
  // OSC 7 report); the server ';' frame then delivers the authoritative
  // value, which must win.
  fireEvent.click(screen.getByRole("button", { name: "cwd a" }));
  expect(screen.getByTestId("cwd-a").textContent).toBe("/workspace/a");

  fireEvent.click(screen.getByRole("button", { name: "deliver server frame" }));
  expect(screen.getByTestId("cwd-a").textContent).toBe(
    "/server/workspace/project",
  );
});
