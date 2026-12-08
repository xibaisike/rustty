import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  decodeHistoryPage,
  decodeScreenSnapshot,
} from "../../packages/app/src/components/terminal/xterm/protocol/history";

/**
 * ws-level end-to-end for preserve-row-tails-on-resize (task 6.1): against a
 * real rustty + zsh session, print a 100-column line, shrink to 60 columns and
 * restore, and verify the hidden tail comes back as stale cells in the live
 * snapshot, keeps its stale flags in paged history, and is found by
 * find-in-history with text unchanged. Requires `cargo build --bin rustty`.
 */

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const BINARY = join(REPO_ROOT, "target/debug/rustty");

const HEAD = "a".repeat(60);
const MARKER = "STALEQUERY";
const TAIL = MARKER + "b".repeat(30);
const WIDE_LINE = HEAD + TAIL; // 100 columns: 60 fresh + 40 stale after restore

const enc = new TextEncoder();
const dec = new TextDecoder();

function frame(opcode, payload) {
  const body = typeof payload === "string" ? enc.encode(payload) : payload;
  const out = new Uint8Array(1 + body.length);
  out[0] = opcode.charCodeAt(0);
  out.set(body, 1);
  return out;
}

function jsonFrame(opcode, value) {
  return frame(opcode, JSON.stringify(value));
}

function rowText(row) {
  return row.cells.map((cell) => cell.text).join("");
}

function findWideRow(rows) {
  return rows.findIndex((row) => rowText(row).startsWith(WIDE_LINE));
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForPort(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await new Promise((resolve) => {
      const sock = net.connect(port, "127.0.0.1");
      sock.once("connect", () => {
        sock.destroy();
        resolve(true);
      });
      sock.once("error", () => resolve(false));
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`rustty did not listen on ${port} within ${timeoutMs}ms`);
}

describe.skipIf(!existsSync(BINARY))(
  "resize stale tails over the ws protocol (build target/debug/rustty first)",
  () => {
    let child;
    let ws;
    let cwd;
    const log = [];
    const notify = [];

    function send(data) {
      ws.send(data);
    }

    /** Wait for a message matching pred, scanning the whole log first. */
    function waitFor(pred, what, { after = 0, timeout = 15000 } = {}) {
      return new Promise((resolve, reject) => {
        const scan = () => {
          for (let i = after; i < log.length; i++) {
            if (pred(log[i])) return log[i];
          }
          return undefined;
        };
        const hit = scan();
        if (hit !== undefined) return resolve(hit);
        const timer = setTimeout(() => {
          const idx = notify.indexOf(check);
          if (idx >= 0) notify.splice(idx, 1);
          reject(new Error(`timed out waiting for ${what}`));
        }, timeout);
        const check = () => {
          let found;
          try {
            found = scan();
          } catch (err) {
            // pred may throw to surface protocol error frames; reject the
            // waiter instead of letting it escape the ws message listener.
            clearTimeout(timer);
            const idx = notify.indexOf(check);
            if (idx >= 0) notify.splice(idx, 1);
            reject(err);
            return;
          }
          if (found !== undefined) {
            clearTimeout(timer);
            const idx = notify.indexOf(check);
            if (idx >= 0) notify.splice(idx, 1);
            resolve(found);
          }
        };
        notify.push(check);
      });
    }

    const isSnapshot = (m) => m[0] === ":".charCodeAt(0);
    const isMeta = (m) => m[0] === "5".charCodeAt(0);
    const snapshotOf = (m) => decodeScreenSnapshot(m.subarray(1));
    const metaOf = (m) => JSON.parse(dec.decode(m.subarray(1)));

    function latestMeta() {
      for (let i = log.length - 1; i >= 0; i--) {
        if (isMeta(log[i])) return metaOf(log[i]);
      }
      throw new Error("no history metadata received yet");
    }

    /** Force a fresh snapshot ('5') and return the decoded frame. */
    async function requestSnapshot() {
      const after = log.length;
      send(frame("5", ""));
      const msg = await waitFor(isSnapshot, "forced snapshot", { after });
      return snapshotOf(msg);
    }

    beforeAll(async () => {
      cwd = mkdtempSync(join(tmpdir(), "rustty-stale-"));
      const port = await freePort();
      child = spawn(
        BINARY,
        [
          "-i",
          "127.0.0.1",
          "-p",
          String(port),
          "-W",
          "-R",
          "1000",
          "-w",
          cwd,
          "--",
          "zsh",
          "-f",
        ],
        { stdio: ["ignore", "ignore", "pipe"] },
      );
      child.stderr.resume();
      await waitForPort(port, 15000);

      ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      ws.binaryType = "arraybuffer";
      ws.addEventListener("message", (ev) => {
        log.push(new Uint8Array(ev.data));
        for (const check of [...notify]) check();
      });
      await new Promise((resolve, reject) => {
        ws.addEventListener("open", resolve, { once: true });
        ws.addEventListener("error", () => reject(new Error("ws connect failed")), {
          once: true,
        });
      });
      // The '{' opcode is the JSON's own first byte: send plain JSON.
      send(
        enc.encode(
          JSON.stringify({
            columns: 120,
            rows: 24,
            pid: "stale-tails-e2e",
            cell_diff: true,
          }),
        ),
      );
      await waitFor(isSnapshot, "initial snapshot");
      await waitFor(isMeta, "initial history metadata");
    }, 30000);

    afterAll(async () => {
      try {
        ws?.close();
      } catch {}
      if (child && child.exitCode === null) {
        child.kill("SIGTERM");
        await new Promise((resolve) => {
          child.once("exit", resolve);
          setTimeout(() => {
            child.kill("SIGKILL");
            resolve();
          }, 3000);
        });
      }
      if (cwd) rmSync(cwd, { recursive: true, force: true });
    });

    test(
      "shrink and restore re-exposes the tail as stale; history and search keep it",
      async () => {
        // 1. Print the 100-column line at 120 columns.
        send(
          frame(
            "0",
            "printf 'a%.0s' {1..60}; printf 'STALEQUERY'; printf 'b%.0s' {1..30}; printf '\\n'\n",
          ),
        );
        let snap;
        let rowIndex = -1;
        const printDeadline = Date.now() + 15000;
        while (Date.now() < printDeadline) {
          snap = await requestSnapshot();
          rowIndex = findWideRow(snap.screen);
          if (rowIndex >= 0) break;
          await new Promise((r) => setTimeout(r, 200));
        }
        expect(rowIndex, "wide line visible on the live screen").toBeGreaterThanOrEqual(0);
        expect(snap.columns).toBe(120);
        expect(
          snap.screen[rowIndex].cells.slice(0, 100).every((c) => !c.stale),
          "freshly printed cells are not stale",
        ).toBe(true);
        const wideAbsRow = latestMeta().screen_start + rowIndex;

        // 2. Shrink to 60 columns (the tail hides), then restore to 120.
        let after = log.length;
        send(jsonFrame("1", { columns: 60, rows: 24 }));
        const narrow = await waitFor(
          (m) => isSnapshot(m) && snapshotOf(m).columns === 60,
          "post-shrink snapshot",
          { after },
        );
        expect(snapshotOf(narrow).columns).toBe(60);
        await new Promise((r) => setTimeout(r, 400)); // let zsh redraw at 60

        after = log.length;
        send(jsonFrame("1", { columns: 120, rows: 24 }));
        const restoredMsg = await waitFor(
          (m) => isSnapshot(m) && snapshotOf(m).columns === 120,
          "post-restore snapshot",
          { after },
        );
        const restored = snapshotOf(restoredMsg);
        const restoredRow = findWideRow(restored.screen);
        expect(restoredRow, "wide line survives shrink+restore").toBeGreaterThanOrEqual(0);
        const cells = restored.screen[restoredRow].cells;
        expect(rowText(restored.screen[restoredRow]).startsWith(WIDE_LINE)).toBe(true);
        for (let col = 0; col < 100; col++) {
          expect(cells[col].stale, `cell ${col} stale flag`).toBe(col >= 60);
        }

        // 3. Scroll the line into history; its stale flags must persist.
        send(frame("0", "printf '\\n%.0s' {1..40}\n"));
        await waitFor(
          (m) => isMeta(m) && metaOf(m).screen_start > wideAbsRow,
          "wide line scrolled into history",
        );
        const meta = latestMeta();
        after = log.length;
        send(
          jsonFrame("4", {
            generation: meta.generation,
            before: meta.screen_start,
            limit: 60,
          }),
        );
        const pageMsg = await waitFor(
          (m) => m[0] === "6".charCodeAt(0) || m[0] === "7".charCodeAt(0),
          "history page",
          { after },
        );
        if (pageMsg[0] === "7".charCodeAt(0)) {
          throw new Error(`history error: ${dec.decode(pageMsg.subarray(1))}`);
        }
        const page = decodeHistoryPage(pageMsg.subarray(1));
        expect(page).not.toBeNull();
        const pageIdx = findWideRow(page.rows);
        expect(pageIdx, "wide line present in paged history").toBeGreaterThanOrEqual(0);
        expect(page.start + pageIdx).toBe(wideAbsRow);
        const historyCells = page.rows[pageIdx].cells;
        expect(rowText(page.rows[pageIdx]).startsWith(WIDE_LINE)).toBe(true);
        for (let col = 0; col < 100; col++) {
          expect(historyCells[col].stale, `history cell ${col} stale flag`).toBe(
            col >= 60,
          );
        }

        // 4. Find-in-history locates text that lives only in the stale tail.
        after = log.length;
        send(
          jsonFrame("7", {
            id: 42,
            generation: meta.generation,
            query: MARKER,
          }),
        );
        const searchMsg = await waitFor(
          (m) => {
            if (m[0] === "e".charCodeAt(0)) {
              throw new Error(`search error: ${dec.decode(m.subarray(1))}`);
            }
            return (
              m[0] === "r".charCodeAt(0) &&
              JSON.parse(dec.decode(m.subarray(1))).id === 42
            );
          },
          "search results",
          { after },
        );
        const results = JSON.parse(dec.decode(searchMsg.subarray(1)));
        // SearchMatch is a [row, col, len] tuple on the wire.
        const hit = results.matches.find((m) => m[0] === wideAbsRow);
        expect(hit, "marker found in the stale tail").toBeDefined();
        expect(hit[1]).toBe(60);
        expect(hit[2]).toBe(MARKER.length);
      },
      60000,
    );
  },
);