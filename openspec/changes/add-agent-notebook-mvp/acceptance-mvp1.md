# MVP-1 Acceptance Record (tasks 7.2 + 7.3)

Change: `add-agent-notebook-mvp` · Board task-4 · Executed by kit-core · 2026-10-23 (Asia/Shanghai)
Verdict: **PASS** — both the 7.2 real-run/byte-identity acceptance and the 7.3 headline
mid-run-reload acceptance (design D9) completed green against the REAL engine and server.

Secrets discipline: `DEEPSEEK_API_KEY` was extracted from `~/.dsh/.credentials.yaml` into the
SERVER PROCESS ENV only (shell substitution, never echoed, never stored in `config.json` or any
tracked file). It appears below only as `$DEEPSEEK_API_KEY`.

## Environment

- Host tooling: node v24.21.0, npm 11.19.0, cargo-built `target/debug/ttyd` (dev profile,
  `cargo build` exit 0), DSH CLI `0.2.1-rc.2` (same version the contract-v0 fixtures were
  sampled with), Playwright 1.60.0 (resolved from `packages/app/node_modules` via
  `createRequire`; chromium-1223 from `~/.cache/ms-playwright`), headless.
- Server: ttyd on port 7999 (7681/3080 left to the user), credential-less (auth pass-through;
  `GET /token` → `{"token":""}`, which the harness maps to "no auth").
- Engine route: `dsh-headless` registry entry with the proxy overlay
  `/home/xibai/ttyx/dsh-llm-patch.yml` (copy of
  `packages/xterm-kit/tests/fixtures/dsh-llm-patch.sample.yml`; no secrets inside).
- Notebook workspace: `/home/xibai/nb-harness-ws` (under `--file-root /home/xibai`) with
  `alpha.txt`, `beta.txt`, `gamma.txt`, `notes.md`.
- Server run logs: `/home/xibai/nb-harness-logs/<runId>.log` (kept as evidence).
- Client sidecars: `/home/xibai/nb-harness-ws/runs/<runId>.ndjson` (kept as evidence), written
  through the workspace files API (`createHttpFileStorage` → `POST /api/files/upload`).

## Step 0 — port convergence (precondition, same work item)

Per the lead's ruling: `src/runtime/types.ts` dropped its locally declared
`RunByteSink`/`RunHandle`/`RunChannelPort` trio and re-exports them type-only from
`../controllers/NotebookController` (canonical, consumer-owned); `RunStreamOptions` /
`AgentChannelError` / `errors.ts` stay the canonical transport vocabulary; the
`controllers/index.ts` disambiguation stopgap was reverted to full re-export.
Result: package-wide `npm run typecheck` → 0 errors, no TS2308; `tests/runtime` 47/47 green.

## Setup commands (reproduce)

```bash
# workspace (incl. the runs/ dir — see "Known gap" below)
mkdir -p /home/xibai/nb-harness-ws/runs /home/xibai/nb-harness-logs
cd /home/xibai/nb-harness-ws && printf 'alpha\n' > alpha.txt && printf 'beta\n' > beta.txt \
  && printf 'gamma\n' > gamma.txt && printf '# harness workspace notes\n' > notes.md

# engine overlay + registry
cp packages/xterm-kit/tests/fixtures/dsh-llm-patch.sample.yml /home/xibai/ttyx/dsh-llm-patch.yml
# config.json → engines.dsh-headless.args = ["headless","--patch","/home/xibai/ttyx/dsh-llm-patch.yml","--json"]
# (engines section only; resume_flag ["--session-id","{sessionId}"], prompt_via "stdin" unchanged)

# manual argv verification BEFORE wiring (stdin prompt, positional-profile shorthand):
echo "reply with the single word: ok" | DEEPSEEK_API_KEY=$DEEPSEEK_API_KEY \
  dsh headless --patch /home/xibai/ttyx/dsh-llm-patch.yml --json
# → clean NDJSON success run (session/…/final), exit 0

# harness bundle + server
cd packages/xterm-kit && npm run build:harness        # vite build → dev/dist
cd /home/xibai/ttyx && DEEPSEEK_API_KEY=$DEEPSEEK_API_KEY target/debug/ttyd -p 7999 \
  --engines-config ./config.json \
  -I packages/xterm-kit/dev/dist/index.html -D packages/xterm-kit/dev/dist \
  --file-root /home/xibai --agent-log-dir /home/xibai/nb-harness-logs -W

# probes
curl -s http://127.0.0.1:7999/api/agent/engines   # dsh-headless listed, envNames only (no values)
curl -s http://127.0.0.1:7999/token               # {"token":""}
```

## Harness (task 7.2 deliverable)

Files: `packages/xterm-kit/dev/index.html`, `dev/main.tsx`, `dev/vite.config.ts`,
`dev/harness.css`, npm script `build:harness`; served by the real ttyd (`-I`/`-D`) so page,
REST, WS, and files API share one origin (no CORS — closest to prod).

Wiring: `fetchAuthToken` (tolerant; empty→no-auth) → `createBrowserTransport` →
`AgentChannel` → `NotebookController` → `NotebookModel` → `NotebookView` (task 5.x views).
Sidecars: `HttpSidecarSink` (in `dev/main.tsx`) over `createHttpFileStorage`, path
`sidecarPathFor("nb-harness-ws/notebook.md", runId)` = `nb-harness-ws/runs/<runId>.ndjson`.
The FileStorage port is TEXT while the sidecar is BYTES, so the sink decodes with a streaming
`TextDecoder` (a partial multi-byte tail is held, never written, never replaced) and writes the
full accumulated text per flush (upload = atomic overwrite); for valid UTF-8
`encode(decode(bytes)) === bytes`, and every recovery offset is derived from the FILE's bytes
(`encode(content).length`), never from ack counters — a held tail can therefore never create a
gap. Failed writes are retried by the sidecar with the same merged chunk object (re-queue at
front); chunk identity dedupes the retry decode. `PagehideFlushPolicy` tracks every sidecar
(pre-proves 8.2's live wiring for task-5).

Reload-recovery glue (harness-level; production UX is task 8.3): active-run binding in
`localStorage`; on load `channel.listRuns()` → read persisted sidecar (files API) → replay its
bytes through `DshHeadlessAdapter` into the model (`beginRun` + `applyEvents` + `flushNow`) →
cell badge `reconnecting` → `channel.attachRun(runId, sinceBytes = file byte length)` with the
async flush-first `getPersistedLength` provider → `attached` → `running` → streams to exit.
Automation hooks: `window.__xkHarness` / `window.__xkHarnessReady`.

Known gap workaround (lead's note, task-11 diff held until task-4 completes): the files API
could not create missing parent directories, so `runs/` was created manually with
`mkdir -p /home/xibai/nb-harness-ws/runs` before the acceptance runs. No client-side
workaround was built.

## 7.2 — real run streams into the markdown cell and finalizes; sidecar == server log

Script: `packages/xterm-kit/dev/acceptance-72.mjs` (`node dev/acceptance-72.mjs`, server up).
Flow: open harness → preseeded agent cell prompt "list files, then reply ok" → Run → observe
streaming markdown region under the agent header → wait completion → assert finalized cell +
footer + done badge → wait sidecar flush → compare files on disk.

PASS run: `run-1a16963e3fd-2`

- Run phase `completed`; badge `done`; exactly one finalized markdown cell; footer
  `run: completed · engine: dsh-headless 0.2.1-rc.2 · session: session-…` present.
- Byte comparison method: node `fs.readFileSync` of
  `/home/xibai/nb-harness-ws/runs/run-1a16963e3fd-2.ndjson` vs
  `/home/xibai/nb-harness-logs/run-1a16963e3fd-2.log`, then `Buffer.equals` + SHA-256.
- Result: **identical** — 1657 == 1657 bytes; sha256 both
  `a40df9224915565be28000415e49135c1d2fcdbaa8a1edf55b599552b89c5627`.
- Sidecar is clean NDJSON: 13 lines, every line JSON-parseable; 1 `tool_call` line == model
  `toolBlocks` 1 (engine chose a single `glob` call this run — assertions are
  self-consistency (≥1 and sidecar==model), not fixture-pinned).
- Sidecar counters at end: persisted == received == 1657, pending 0.
- Console errors during the whole page session: **0**.
- An earlier full pass (`run-1a16962b63e-1`, 1259 B, sha `9e50f252…`, also byte-identical)
  exercised the same path; its log/sidecar are kept in the evidence dirs.

## 7.3 — headline acceptance: reload mid-run, resume from persisted offset, no gap/no duplication

Script: `packages/xterm-kit/dev/acceptance-73.mjs`. Flow: start the real run → wait until
genuinely mid-run (run-start applied, eventCount ≥ 3, sidecar persistedLength > 0, phase
streaming) → `page.reload()` → assert recovery facts → wait completion → assert no
gap/duplication.

PASS run: `run-1a16966b262-5`

- Pre-reload: phase `streaming`, eventCount 3, sidecar persisted == received == **217** bytes,
  localStorage binding present for the run.
- After reload: `window.__xkHarness.recovery` = { runId match, **sinceBytes 217** (== the
  persisted length — the design-D5 resume point, taken from the sidecar FILE bytes),
  **reconnectingShown true**, attached true }. The `reconnecting` badge is set synchronously
  by the recovery path before attach; on localhost the reattach ack lands in <50 ms so the DOM
  badge is a flash (polling observed 0 frames of it — the hook flag is the deterministic
  evidence; the badge rendering itself is RTL-tested in task 5.2).
- Catch-up + live streaming to completion: phase `completed`, eventCount 19, exit frame
  processed (`recovery.exited` true), binding cleared.
- **No gap / no duplication:**
  - Strong check: sidecar file vs server log **byte-identical** — 3183 == 3183 bytes, sha256
    both `af1f63ed0a48f65aeccdbf61ee51ee9f3e6d1bd5b6b8e302293494dcb8145dad`
    (`Buffer.equals` + SHA-256 on the two files). Any missed or doubled frame breaks identity.
  - Offset arithmetic: 217 (seed replayed from the persisted file) + 2966 (bytes appended
    post-reload, sidecar persisted == received) == 3183 == log length.
  - Model-level duplication check: exactly **1** finalized output cell for the run, **1** `h1`
    agent header, rendered tool blocks **2** == model `toolBlocks` **2** == sidecar
    `tool_call` lines **2** (this run went bash→sandbox-error→glob, the fixture shape).
  - Sidecar parses as clean NDJSON end to end (18 lines).
- Console errors across load → run → reload → recovery → completion: **0**.
- Development-run note: the preceding attempt (`run-1a16965bade-4`) was functionally a full
  pass (byte-identical 1875 B, sha `4f9690df…`, sinceBytes 217 == persisted, 2==2==2 tool
  consistency) but tripped a script-side assertion bug (counting raw `> [tool:` markers in
  `textContent` instead of rendered `[data-tool-call]` sections, and comparing the post-reload
  sidecar counter to the log length without the seed term). Both assertion bugs were in the
  acceptance SCRIPT, never in the product; the fixed script produced the recorded PASS.

## Evidence locations (kept)

- Server logs: `/home/xibai/nb-harness-logs/run-1a169620274-0.log`,
  `run-1a16962b63e-1.log`, `run-1a16963e3fd-2.log`, `run-1a16964e4f2-3.log`,
  `run-1a16965bade-4.log`, `run-1a16966b262-5.log`.
- Client sidecars: `/home/xibai/nb-harness-ws/runs/<runId>.ndjson` for the same ids.
- Scripts + harness source: `packages/xterm-kit/dev/` (acceptance-lib.mjs,
  acceptance-72.mjs, acceptance-73.mjs, main.tsx, index.html, vite.config.ts, harness.css).

## Cleanup

- ttyd background server on :7999 killed after the acceptance runs; evidence dirs retained.
- `config.json` change is engines-section-only (the `--patch` arg); `dsh-llm-patch.yml` stays
  at the repo root for future dev-harness use (contains no secrets).
