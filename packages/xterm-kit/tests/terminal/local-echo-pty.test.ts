/**
 * LocalEchoPty unit tests (WP3): the mock line discipline — greeting on
 * first subscription, keystroke echo, Enter running commands, Backspace,
 * Ctrl-C, the help/clear/exit/not-found commands, escape-sequence swallow,
 * and the silence guarantees after exit/unsubscribe/dispose.
 */
import { describe, expect, it, vi } from "vitest";

import { LocalEchoPty, localEchoPtyFactory } from "../../src/terminal/LocalEchoPty";

/** Subscribe and capture output; `text()` is the joined transcript so far. */
function transcript(pty: LocalEchoPty) {
  const chunks: string[] = [];
  const off = pty.onData((data) => chunks.push(data));
  return { text: (): string => chunks.join(""), off };
}

describe("LocalEchoPty (WP3)", () => {
  it("greets with the prompt when the first data listener subscribes", () => {
    const pty = new LocalEchoPty();
    const t = transcript(pty);
    expect(t.text()).toContain("local echo shell");
    expect(t.text()).toContain("$ ");
    pty.dispose();
  });

  it("a fresh instance greets once — re-subscribing does not replay it", () => {
    const pty = new LocalEchoPty();
    const first = transcript(pty);
    const second = transcript(pty);
    pty.write("x");
    // greeting + echo in the first transcript; only the echo in the second
    expect(first.text()).toContain("local echo shell");
    expect(second.text()).toBe("x");
    pty.dispose();
  });

  it("echoes typed input and answers an unknown command on Enter", () => {
    const pty = new LocalEchoPty();
    const t = transcript(pty);
    pty.write("wat");
    expect(t.text()).toContain("wat"); // the echoed keystrokes
    pty.write("\r");
    expect(t.text()).toContain("wat: command not found (local echo)\r\n$ ");
    pty.dispose();
  });

  it("answers help with the command list", () => {
    const pty = new LocalEchoPty();
    const t = transcript(pty);
    pty.write("help\r");
    expect(t.text()).toContain("local echo shell — commands:");
    expect(t.text()).toContain("clear");
    expect(t.text()).toContain("exit");
    pty.dispose();
  });

  it("clear emits the erase-screen + cursor-home sequence", () => {
    const pty = new LocalEchoPty();
    const t = transcript(pty);
    pty.write("clear\r");
    expect(t.text()).toContain("\x1b[2J\x1b[H");
    pty.dispose();
  });

  it("an empty line just re-prompts", () => {
    const pty = new LocalEchoPty();
    const t = transcript(pty);
    pty.write("\r");
    expect(t.text().endsWith("\r\n$ ")).toBe(true);
    pty.dispose();
  });

  it("backspace erases one character (surrogate-safe) before the command runs", () => {
    const pty = new LocalEchoPty();
    const t = transcript(pty);
    pty.write("helpo");
    pty.write("\x7f"); // erase the "o" → "help"
    pty.write("\r");
    expect(t.text()).toContain("\b \b"); // the erase sequence
    expect(t.text()).toContain("local echo shell — commands:"); // help ran…
    expect(t.text()).not.toContain("helpo: command not found"); // …not the typo
    pty.dispose();
  });

  it("backspace on an empty line is a no-op", () => {
    const pty = new LocalEchoPty();
    const t = transcript(pty);
    const before = t.text();
    pty.write("\x7f");
    expect(t.text()).toBe(before);
    pty.dispose();
  });

  it("ctrl-c abandons the line with ^C and a fresh prompt", () => {
    const pty = new LocalEchoPty();
    const t = transcript(pty);
    pty.write("hel");
    pty.write("\x03");
    expect(t.text()).toContain("^C\r\n$ ");
    pty.write("\r"); // the abandoned line must not run
    expect(t.text()).not.toContain("hel: command not found");
    pty.dispose();
  });

  it("swallows escape sequences (arrow keys echo nothing)", () => {
    const pty = new LocalEchoPty();
    const t = transcript(pty);
    const before = t.text();
    pty.write("\x1b[A"); // CSI: cursor up
    pty.write("\x1bOb"); // SS3: e.g. alt-mode function keys
    pty.write("\x1bb"); // two-byte Alt-b
    expect(t.text()).toBe(before);
    pty.dispose();
  });

  it("exit fires onExit with code 0 and silences the session", () => {
    const pty = new LocalEchoPty();
    const t = transcript(pty);
    const onExit = vi.fn();
    pty.onExit(onExit);
    pty.write("exit\r");
    expect(t.text()).toContain("exit\r\n");
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledWith({ code: 0 });
    const atExit = t.text();
    pty.write("help\r"); // a dead PTY answers nothing
    expect(t.text()).toBe(atExit);
    expect(onExit).toHaveBeenCalledTimes(1);
    pty.dispose();
  });

  it("unsubscribed listeners stop receiving output", () => {
    const pty = new LocalEchoPty();
    const t = transcript(pty);
    t.off();
    const atOff = t.text();
    pty.write("help\r");
    expect(t.text()).toBe(atOff);
    pty.dispose();
  });

  it("dispose silences all listeners, inertly re-subscribes, and is idempotent", () => {
    const pty = new LocalEchoPty();
    const onData = vi.fn();
    const onExit = vi.fn();
    pty.onData(onData);
    pty.onExit(onExit);
    const callsBefore = onData.mock.calls.length; // the greeting
    pty.dispose();
    pty.dispose(); // idempotent
    pty.write("help\r");
    expect(onData.mock.calls.length).toBe(callsBefore);
    expect(onExit).not.toHaveBeenCalled();
    // subscribing AFTER dispose is an inert no-op
    const late = vi.fn();
    pty.onData(late);
    pty.write("x");
    expect(late).not.toHaveBeenCalled();
  });

  it("resize is accepted and produces no output", () => {
    const pty = new LocalEchoPty();
    const t = transcript(pty);
    const before = t.text();
    pty.resize(120, 40);
    expect(t.text()).toBe(before);
    pty.dispose();
  });

  it("localEchoPtyFactory builds a fresh instance per call", () => {
    const a = localEchoPtyFactory("cell-1", "one");
    const b = localEchoPtyFactory("cell-2", "two");
    expect(a).toBeInstanceOf(LocalEchoPty);
    expect(b).toBeInstanceOf(LocalEchoPty);
    expect(a).not.toBe(b);
    a.dispose();
    b.dispose();
  });
});
