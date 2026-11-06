# DSH headless fixtures

Sampled real `dsh headless --json` runs, frozen as contract-v0 test data for the
`add-agent-notebook-mvp` change (tasks 2.1 / 2.3).

## Engine metadata (run-metadata shape)

- `engine`: `dsh-headless`
- `engineVersion`: `0.2.1-rc.2` (DSH CLI used for all three fixtures, sampled 2026-10-23, Asia/Shanghai)
- Capture command shape:
  `DEEPSEEK_API_KEY=<key> dsh --profile headless --patch dsh-llm-patch.sample.yml --json "<task>" > fixture.ndjson`
- `dsh-llm-patch.sample.yml` records the environment-specific provider overlay used
  during sampling (anthropic-compatible proxy `baseURL` + model list). It contains no
  secrets; the API key came from the environment only.

## Files

| File | Run | Notable event types |
| --- | --- | --- |
| `dsh-success-simple.ndjson` | `"reply with the single word: ok"` — success, no tools | `session`, `status` (turn_start/step_start/step_end/turn_end), `thinking`, `text`, `final` |
| `dsh-success-tools.ndjson` | `"list files, then reply ok"` — success with tool use | above plus `tool_call` (`{callId, tool, input}`) and `tool_result` (`{callId, status: error\|completed, result}`) |
| `dsh-error-missing-credential.ndjson` | no key at all on the default provider route — error path | `session`, `status` ×4 with `turn_end.reason = {kind:"error", error:{message, code:"MISSING_CREDENTIAL"}}`, empty `final` |
| `dsh-error-auth.ndjson` | invalid key against the anthropic-compatible proxy route — error path | same shape, `turn_end.reason.error = {message, code:"AUTH", status:401}`; `step_end` carries NO `usage` object (usage is optional) |

## Observed schema notes (contract v0 inputs)

- First stdout line is always `{"type":"session","sessionId":"session-<uuid>","cwd":"<abs path>"}`.
- `status.phase` ∈ `turn_start | step_start | step_end | turn_end`; `step_end` carries a
  `usage` object (`inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `totalTokens`);
  `turn_end` carries `reason` (`{kind:"completed"}` or `{kind:"error",error:{message,code}}`).
- Message content arrives as whole-per-step `{"type":"thinking","text":...}` and
  `{"type":"text","text":...}` events (no intra-event delta stream observed at this sampling).
- Tool lifecycle: `tool_call` then `tool_result` correlated by `callId`; `tool_result.status`
  observed as `completed` and `error`.
- `{"type":"final","text":...}` is the last event; exit code 0 on success, 1 on error runs.
- Diagnostics (`dsh: MISSING_CREDENTIAL: ...`) go to stderr only; stdout stays clean NDJSON.
- No subagent events observed in these runs; per design risk note, subagent visibility may
  degrade to tool-call granularity (task 9.1 handles both shapes).
