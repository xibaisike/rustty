# T1 spike notes: dsh MCP wiring (verified 2026-12-03)

Environment: dsh 0.1.0-rc.7 via `node ~/.dsh/profiles/node_modules/@deepseek-ai/dsh/lib/bin.js`
(no `dsh` wrapper on PATH in non-interactive shells; packages symlink to
/mnt/data/projects/deepseek-harness).

## Verified without an LLM key

1. **Patch syntax**: `--patch` overlays are id-targeted overrides only; NEW plugins
   must use an insert list:
   ```yaml
   - insert:
       - id: mcp-ttyx
         name: '@deepseek-ai/dsh-mcp-client'
         config:
           serverName: ttyx
           transport: streamable-http
           url: !!js process.env.TTYX_CAPTURE_URL
           headers:
             Authorization: !!js '`Bearer ${process.env.TTYX_CAPTURE_TOKEN}`'
           failOnStartupError: true
           reconnect:
             enabled: false
   ```
2. **Live connection**: with the spike MCP server on 127.0.0.1:7999, dsh boot sent
   `initialize`, `notifications/initialized`, `tools/list` with the env-injected
   Bearer token. Plain-JSON responses accepted; GET -> 405 tolerated.
3. **Fail-fast**: unreachable URL + `failOnStartupError: true` -> boot fails at
   `mcp-ttyx` (ECONNREFUSED), nonzero exit.
4. **Native tool disabling**: id-targeted `disabled: true` merges correctly
   (verified via `--dump-config`): tool-bash, tool-pwsh, tool-jobs, tool-fs,
   tool-fs-search, tool-skill, tool-subagent-control, tool-subagent-list-agents,
   tool-subagent, tool-subagent-fork, tool-subagent-report, tool-workflow,
   tool-todo, tool-goal, tool-ralph, tool-str-replace-editor, tool-web,
   code-runtime.
5. `--patch` is repeatable: LLM patch + capture patch compose in order.

## Blockers found

- **No DEEPSEEK_API_KEY** in the shell env, the running ttyd server env, or dsh
  credentials. Model-driven tool *calls* (T1.1 tail, T1.2 NDJSON tool list, T6.1
  real run, T8.1) cannot be verified until a key is available.
- **Pre-existing local dsh bug**: `~/.dsh/.credentials.yaml` has a numeric
  `version:` which this dsh build rejects ("must be a string"), failing EVERY
  headless boot at the credentials plugin (also affects the existing notebook
  engine). Spike workaround: `- id: credentials\n  disabled: true` in the patch
  (the capture engine gets its key from env, so credentials-local is unneeded).
  Permanent fix alternative: quote the version in the yaml (user-owned file).

## Working spike files

- /tmp/ttyx-mcp-spike/server.mjs (minimal streamable-HTTP MCP server, 1 tool)
- /tmp/ttyx-mcp-spike/capture-patch.yml (insert + disables + credentials workaround)

## Decisions (user, 2026-12-03)

- Continue implementation without DEEPSEEK_API_KEY: T2-T5/T7 build with stub
  engines; LLM-dependent verifications (1.1 tool call, 1.2 NDJSON tool list,
  6.1 real run, 8.1) stay unchecked until a key is available.
- Credentials yaml stays untouched; the capture patch disables credentials-local.

## Implications for design/tasks

- D6 confirmed feasible; capture patch = insert(mcp-ttyx) + native-tool disables
  + credentials disable (until the local yaml is fixed).
- Engine template `dsh-capture` args: `headless --patch <llm-patch> --patch <capture-patch>`
  (prompt via stdin per existing template; note: this dsh build's headless app has
  no `--json` flag — the existing dsh-headless template's `--json` arg becomes part
  of the task text; verify adapter expectations in T6).

## T6 findings (2026-12-03)

- Adapter check resolved the `--json` question: the server NEVER parses engine
  stdout (agent/PROTOCOL.md, design D3/D5 of the notebook change); the capture
  orchestrator only watches exit/progress. `--json` is therefore unnecessary
  for the capture engine and was omitted.
- Prompt delivery: the verified dsh build's headless app takes the task as a
  POSITIONAL argument (commander `[task...]`); it has no stdin reader and no
  `--session-id` flag. Template uses `prompt_via: "argv-last"` (prompt appended
  as final argv) and an empty resume_flag. This is the documented headless
  interface, so it also holds for patched builds that add stdin/JSON modes.
- Landed: `dsh-capture-patch.yml` at repo root (spike patch verbatim, comments
  adjusted); `dsh-capture` template in config.json referencing
  `/home/xibai/ttyx/dsh-{llm,capture}-patch.yml` (same deployment-path
  convention as dsh-headless) with the `${secret:DEEPSEEK_API_KEY}` env ref.
- Verified: `repository_config_json_provides_the_dsh_capture_engine` (config.rs)
  pins the structural invariants; `dsh --profile headless --patch
  dsh-capture-patch.yml --dump-config` shows mcp-ttyx mounted
  (failOnStartupError: true) and all 19 targeted plugins disabled.
- 6.1 stays unchecked: the real-run verification (agent connects + lists tools
  against a live ttyx endpoint) needs DEEPSEEK_API_KEY (user decision above).

## T7 findings (2026-12-03)

- snapshotApi.ts: `SnapshotCaptureStatus` + `DeepCaptureHandle` types; list
  response carries `capture` (null when no job); new `startDeepCapture` posts
  `?deep=1` and parses the 202 handle; `createSnapshot` is full-only now.
- SnapshotModel/Controller needed no structural change: capture state flows
  through the polled list data; the container's existing post-mutation refresh
  surfaces the running job immediately after the 202.
- SnapshotsSection: pending line (page count) + deep button locked while
  running; failed line with the server reason; done shows no line (snapshot
  appears in the list). Tooltip reworded to the non-shell eligibility rule.
- Tests: 49 snapshot frontend tests green (api 19, model 4, section 26);
  `tsc --noEmit` clean. Full app suite: 3 pre-existing failures in
  DockShell/SettingsDialog (the user's in-progress dock/theme work — those
  tests import no snapshot code).
- 7.2 stays unchecked: implementation + component tests are done, but the
  manual browser check against a `man` session cannot run in this environment
  (no browser available).

## T8.2 coverage map (existing dedicated tests)

- Post-exit keys never reach the shell:
  `mcp::tests::linux::tools_drive_a_real_pager_to_a_deep_snapshot` (keys after
  `more` exits refused; shell shows MCP_DONE_MARKER, no injected bytes) and
  `finalize::tests::restore_is_gated_and_finalize_is_idempotent`.
- Raw-byte/control-char rejection at the endpoint:
  `state::tests::raw_bytes_and_control_text_are_rejected_before_any_write`,
  the injection-refusal leg of the MCP drive test, and `keys::tests`.
- Token cross-session binding:
  `mcp::tests::linux::handshake_lists_tools_and_binds_the_token_to_its_session`
  (A's token advances A, never B; a `session` argument is ignored) and
  `mcp::tests::missing_or_wrong_token_is_rejected_and_get_is_not_served`.
- Native dsh tools absent in the run log: NOT yet covered — needs a real dsh
  run (DEEPSEEK_API_KEY). The T6 `--dump-config` check proves the patch
  disables all 19 native plugins, but the run-log assertion waits for 8.1.
- 8.2 stays unchecked until the native-tools run-log check is possible.