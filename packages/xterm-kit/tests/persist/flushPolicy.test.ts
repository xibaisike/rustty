/**
 * Flush-policy tests (task 8.2): pagehide force-flush of tracked sidecars
 * (jsdom dispatchEvent) and the replay-window bound after a simulated
 * mid-stream unload — bounded by the debounce interval, zeroed by the
 * forced flush (fake timers + real RawByteSidecar).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { PagehideFlushPolicy, type PagehideEventTarget } from "../../src/persist/flushPolicy";
import { RawByteSidecar, type SidecarSink } from "../../src/persist/sidecar";

function bytesOf(text: string): Uint8Array {
  return Uint8Array.from(text, (ch) => ch.charCodeAt(0));
}

function memorySink(): { sink: SidecarSink; written: Uint8Array[] } {
  const written: Uint8Array[] = [];
  return {
    written,
    sink: {
      write: (chunk) => {
        written.push(chunk.slice());
      },
    },
  };
}

/** Unpersisted tail = the bytes a reconnect would have to re-fetch. */
function replayWindow(sidecar: RawByteSidecar): number {
  return sidecar.receivedLength - sidecar.persistedLength;
}

type TestTarget = PagehideEventTarget & { dispatchEvent(event: Event): boolean };
const target = window as unknown as TestTarget;

function firePagehide(): void {
  target.dispatchEvent(new Event("pagehide"));
}

afterEach(() => {
  vi.useRealTimers();
});

describe("PagehideFlushPolicy", () => {
  it("force-flushes tracked sidecars on pagehide; untracked ones stay pending", async () => {
    const { sink } = memorySink();
    const sidecar = new RawByteSidecar({ sink, debounceMs: 250, maxWaitMs: 2000 });
    const policy = new PagehideFlushPolicy(target);
    const untrack = policy.track(sidecar);
    expect(policy.trackedCount).toBe(1);

    sidecar.append(bytesOf("0123456789")); // 10 bytes, debounce pending
    expect(replayWindow(sidecar)).toBe(10);

    firePagehide();
    // The window handler flushes fire-and-forget; awaiting flushAll() again
    // is idempotent and settles the same promise chain.
    await policy.flushAll();
    expect(sidecar.persistedLength).toBe(10);
    expect(replayWindow(sidecar)).toBe(0);

    // Untracked sidecars are no longer force-flushed.
    untrack();
    untrack(); // idempotent
    expect(policy.trackedCount).toBe(0);
    sidecar.append(bytesOf("ABCDE"));
    firePagehide();
    await policy.flushAll();
    expect(sidecar.persistedLength).toBe(10);
    expect(replayWindow(sidecar)).toBe(5);

    policy.dispose();
    await sidecar.close();
    expect(sidecar.persistedLength).toBe(15);
  });

  it("flushes every tracked sidecar and swallows sink failures", async () => {
    const healthy = memorySink();
    const healthySidecar = new RawByteSidecar({ sink: healthy.sink, debounceMs: 250, maxWaitMs: 2000 });
    const failingSidecar = new RawByteSidecar({
      sink: {
        write: () => {
          throw new Error("disk full");
        },
      },
      debounceMs: 250,
      maxWaitMs: 2000,
    });
    const policy = new PagehideFlushPolicy(target);
    policy.track(healthySidecar);
    policy.track(failingSidecar);
    policy.track(healthySidecar); // duplicate track is a no-op
    expect(policy.trackedCount).toBe(2);

    healthySidecar.append(bytesOf("ok-bytes"));
    failingSidecar.append(bytesOf("lost-bytes"));
    firePagehide();
    await expect(policy.flushAll()).resolves.toBeUndefined();

    expect(healthySidecar.persistedLength).toBe(8);
    // The failing sidecar re-queued its bytes: persisted stays a contiguous
    // prefix (sidecar invariant) and the sink error surfaces on a direct
    // flush (flushAll's swallow is by design — pagehide must never reject).
    expect(failingSidecar.persistedLength).toBe(0);
    expect(failingSidecar.pendingLength).toBe(10);
    await expect(failingSidecar.flush()).rejects.toThrow("disk full");

    policy.dispose();
    expect(policy.trackedCount).toBe(0);
    await healthySidecar.close();
    failingSidecar.close().catch(() => undefined);
  });

  it("dispose detaches the window listener", async () => {
    const { sink } = memorySink();
    const sidecar = new RawByteSidecar({ sink, debounceMs: 250, maxWaitMs: 2000 });
    const policy = new PagehideFlushPolicy(target);
    policy.track(sidecar);
    policy.dispose();

    sidecar.append(bytesOf("after-dispose"));
    firePagehide();
    await Promise.resolve();
    expect(sidecar.persistedLength).toBe(0); // nothing force-flushed
    await sidecar.close();
  });
});

describe("replay window bound (fake timers)", () => {
  it("window never outlives the debounce interval and pagehide zeroes it mid-stream", async () => {
    vi.useFakeTimers();
    const { sink } = memorySink();
    const debounceMs = 250;
    const maxWaitMs = 2000;
    const sidecar = new RawByteSidecar({ sink, debounceMs, maxWaitMs });
    const policy = new PagehideFlushPolicy(target);
    policy.track(sidecar);

    // t=0: append 5 bytes; before the debounce elapses the window is exactly
    // the bytes appended within the current debounce interval — bounded lag.
    sidecar.append(bytesOf("AAAAA"));
    await vi.advanceTimersByTimeAsync(100);
    expect(replayWindow(sidecar)).toBe(5);

    // A further append restarts the quiet period; the window still only holds
    // bytes younger than debounceMs.
    sidecar.append(bytesOf("BBB"));
    await vi.advanceTimersByTimeAsync(149); // t=249, quiet 149 < 250
    expect(replayWindow(sidecar)).toBe(8);

    // Quiet period reaches the debounce bound → auto flush, window clears.
    await vi.advanceTimersByTimeAsync(101); // t=350, quiet 250 ≥ 250
    expect(replayWindow(sidecar)).toBe(0);

    // Simulated mid-stream unload: bytes younger than the debounce interval
    // are pending, pagehide fires, the forced flush zeroes the window — the
    // next attach replays NOTHING extra (resume offset == received length).
    sidecar.append(bytesOf("CCCC"));
    await vi.advanceTimersByTimeAsync(50); // quiet 50 < 250 → still pending
    expect(replayWindow(sidecar)).toBe(4);
    firePagehide();
    await vi.advanceTimersByTimeAsync(0); // settle the fire-and-forget flush
    await vi.advanceTimersByTimeAsync(0);
    expect(replayWindow(sidecar)).toBe(0);
    expect(sidecar.persistedLength).toBe(sidecar.receivedLength);

    // Continuous streaming: the maxWait bound forces mid-stream flushes even
    // though the debounce quiet period never completes.
    const before = sidecar.persistedLength;
    for (let i = 0; i < 12; i += 1) {
      sidecar.append(bytesOf("E"));
      await vi.advanceTimersByTimeAsync(200); // 12 × 200 = 2400ms > maxWait
    }
    expect(sidecar.persistedLength).toBeGreaterThan(before);
    // After the stream quiets for the debounce interval, the window is zero.
    await vi.advanceTimersByTimeAsync(debounceMs + 50);
    expect(replayWindow(sidecar)).toBe(0);

    policy.dispose();
    await sidecar.close();
  });
});
