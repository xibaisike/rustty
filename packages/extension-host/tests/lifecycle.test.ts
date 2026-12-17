import { describe, expect, it, vi } from "vitest";
import type {
  HostKind,
  HostSession,
  HostSessionFactory,
} from "../src/session/lifecycle.js";
import { HostSessions } from "../src/session/lifecycle.js";

class FakeSession implements HostSession {
  readonly ended: Promise<string>;
  endCalls = 0;
  private resolveEnded!: (reason: string) => void;

  constructor(
    readonly id: string,
    readonly kind: HostKind,
  ) {
    this.ended = new Promise((resolve) => {
      this.resolveEnded = resolve;
    });
  }

  end(): void {
    this.endCalls += 1;
    this.finish("terminated by the host");
  }

  /** The session's own end, as an unexpected exit would report it. */
  finish(reason: string): void {
    this.resolveEnded(reason);
  }
}

function setup(enabled = true) {
  const created: FakeSession[] = [];
  const create: HostSessionFactory = vi.fn((kind: HostKind) => {
    const session = new FakeSession(`${kind}-${created.length + 1}`, kind);
    created.push(session);
    return session;
  });
  const onEnded = vi.fn<(session: HostSession, reason: string) => void>();
  const sessions = new HostSessions({
    isEnabled: () => enabled,
    create,
    onEnded,
  });
  return {
    sessions,
    created,
    create,
    onEnded,
    setEnabled: (v: boolean) => {
      enabled = v;
    },
  };
}

const flush = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

describe("host sessions", () => {
  it("attaches nothing while the setting is off", async () => {
    const { sessions, create, onEnded } = setup(false);

    expect(await sessions.start("worker")).toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(sessions.list()).toEqual([]);
    expect(onEnded).not.toHaveBeenCalled();
  });

  it("attaches a session while the setting is on", async () => {
    const { sessions, created, create } = setup();

    const session = await sessions.start("worker");

    expect(create).toHaveBeenCalledWith("worker");
    expect(session).toBe(created[0]);
    expect(sessions.list()).toEqual([created[0]]);
  });

  it("reads the setting at every start", async () => {
    const { sessions, setEnabled } = setup();

    const first = await sessions.start("worker");
    setEnabled(false);

    expect(await sessions.start("node")).toBeNull();
    expect(sessions.list()).toEqual([first]);
  });

  it("reports an ended session and leaves the others alone", async () => {
    const { sessions, created, onEnded } = setup();
    const worker = await sessions.start("worker");
    const node = await sessions.start("node");

    created[0].finish("worker exited with code 1");
    await flush();

    expect(onEnded).toHaveBeenCalledWith(worker, "worker exited with code 1");
    expect(sessions.list()).toEqual([node]);
  });

  it("asks a live session to end and forgets it once it reports", async () => {
    const { sessions, created, onEnded } = setup();
    const session = await sessions.start("worker");

    expect(sessions.end("nope")).toBe(false);
    expect(sessions.end(session?.id ?? "")).toBe(true);
    await flush();

    expect(created[0].endCalls).toBe(1);
    expect(onEnded).toHaveBeenCalledWith(session, "terminated by the host");
    expect(sessions.list()).toEqual([]);
  });

  it("keeps every live session when an attach fails", async () => {
    const { sessions, created, create } = setup();
    const first = await sessions.start("worker");
    vi.mocked(create).mockImplementationOnce(() => {
      throw new Error("worker refused");
    });

    await expect(sessions.start("worker")).rejects.toThrow("worker refused");
    expect(sessions.list()).toEqual([first]);
    expect(created).toHaveLength(1);
  });
});
