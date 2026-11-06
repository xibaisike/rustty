## Context

The server currently feeds PTY output into both `LineBuf` and a `vt100::Parser`. Reconnect calls `TermState::dump()` and sends the entire formatted scrollback in 32 KiB WebSocket frames before normal traffic resumes. The browser resets xterm and parses every replay byte into its local buffer. Resize changes the live `vt100` and PTY dimensions but does not rebuild or resend the displayed history.

`vt100` 0.16.2 can expose formatted cells from arbitrary scrollback windows by cloning a screen and changing its scrollback offset, but its `set_size` implementation resizes rows without reflowing retained history. xterm 5.5 has no public API for prepending terminal rows; its internal circular list supports insertion events that also move markers.

## Goals / Non-Goals

**Goals:**

- Make reconnect time independent of retained-history byte size until the user scrolls upward.
- Keep one visible xterm instance and use its native renderer, selection, links, Unicode handling, accessibility, and marker tracking for all loaded rows.
- Keep each accepted history page internally consistent with the current terminal generation and ordered with live PTY output.
- Reflow normal-buffer history completely when either terminal dimension changes.
- Confine private xterm access to a version-pinned adapter with focused compatibility tests.

**Non-Goals:**

- Rendering terminal history outside xterm.
- Persisting history across server restarts or beyond the configured retention limit.
- Preserving a historical viewport position across resize; resize returns the client to the newly reflowed live screen.
- Giving alternate-screen applications scrollback. The active alternate screen is restored as current state, while retained history belongs to the normal buffer.
- Loading history in both directions or evicting already loaded client pages in the first implementation; pages form one contiguous prefix immediately before the live buffer.

## Decisions

### Use generation-local display-row coordinates

The server sends a versioned metadata record with unambiguous fields:

```json
{
  "generation": 7,
  "totalRows": 1300,
  "columns": 40,
  "screenStart": 1230,
  "screenRows": 70,
  "oldestRow": 0
}
```

Rows use a half-open generation-local coordinate space. The current screen occupies `[screenStart, totalRows)`, and retained history occupies `[oldestRow, screenStart)`. History requests contain `generation`, `before`, and `limit`; responses contain `generation`, `start`, `end`, current availability bounds, and the row payload.

A generation advances whenever existing coordinates or row contents can become invalid, including full reflow, destructive OSC133 history replacement, reset, or retention eviction. New output that only appends rows does not invalidate existing coordinates. The server reports invalidation before a client can request another page against obsolete coordinates.

This favors explicit invalidation over interpreting offsets relative to a moving live screen. Byte offsets and `LineBuf` newline counts were rejected because wrapping, wide cells, cursor movement, and full-screen terminal behavior make them diverge from display rows.

### Keep `vt100` as the canonical display history

`TermState` gains APIs to return metadata, current formatted state, and bounded formatted row pages. Page extraction reads a consistent session state while the session lock is held. WebSocket responses are placed on the same per-connection outbound queue as PTY output so snapshot, page, invalidation, and live output order cannot race on the wire.

The initial connection sequence is:

```text
attach connection and capture generation
  -> enqueue history metadata
  -> enqueue current formatted screen and modes
  -> drain PTY output queued after the capture
```

The full history dump and replay-byte metadata are retired. `LineBuf` remains available for existing OSC133 behavior but is not used to index history pages.

For page transport, the backend serializes rows as compact cell runs containing text, width, wrapping, colors, and style flags. Structured rows avoid replaying ANSI at the live cursor and let the client construct rows at their final position. A binary representation is preferred over JSON for page payloads; a small JSON envelope may carry generation and range fields.

### Serialize backend-authoritative screen frames with history mutations

The backend derives current-screen snapshots and incremental diffs from the canonical `vt100` state rather than treating client-side terminal output as authoritative. Each frame carries the active history generation and a monotonically increasing sequence number scoped to that generation. Frames share the connection's ordered outbound path with history metadata, pages, invalidations, and PTY output.

The client serializes frame application, history-page insertion, and reset/resize buffer mutations so only one operation can change xterm's buffer at a time. A current-screen snapshot is scoped to the live screen and must not replace already loaded history. Frames from stale generations are discarded; a sequence gap is repaired with a current-screen snapshot before later diffs are applied. This keeps the live view synchronized with backend state without interleaving screen updates into a history insertion.

Alternatives considered:

- ANSI page payloads require a second parser and careful removal of cursor and mode effects before insertion.
- Plain text pages lose attributes, wrapping, and wide-cell fidelity.
- Retaining the raw PTY byte tape makes reflow easy but violates `vt100` ownership, can reproduce obsolete transient operations, and does not provide stable display-row paging.

### Reflow retained logical rows on the backend

`TermState` reconstructs the normal buffer at the requested dimensions from its retained cells and wrap boundaries. Wrapped display rows are joined into logical lines, preserving cell contents and attributes, then wrapped at the new width with wide and combining cells kept valid. The visible screen, cursor, active attributes, input modes, and alternate-screen state are restored after rebuilding the normal history.

The resize transaction holds the session lock while it:

1. Reflows the canonical terminal state at the new rows and columns.
2. Resizes the PTY to the same dimensions.
3. Advances the generation and captures replacement metadata and current state.
4. Enqueues an extended OSC133R full-history reset, metadata, and current state to every attached client in that order.

The server-generated reset uses an extension such as `OSC 133;R;all=<generation> ST`. The shell integration addon treats ordinary `OSC 133;R` exactly as today, but routes the extended form to the lazy-history adapter to clear the complete normal xterm buffer and cached page state. This avoids changing shell-authored command-output erasure behavior.

Replaying the retained raw byte buffer at the new size was rejected as the primary design because retention is newline-based rather than display-row-based and may begin after terminal state-setting sequences. Updating only the visible grid was rejected because historical wrapping would disagree with the advertised width.

### Insert pages through one isolated xterm adapter

A `LazyScrollbackAddon` owns all access to xterm private internals. It tracks the accepted generation, loaded row interval, pending request, and full-reset state. When the viewport approaches the oldest loaded row, it requests one preceding bounded page and suppresses duplicate requests until that request completes or fails.

The adapter converts backend cell runs to xterm `BufferLine` data and inserts them at the beginning of the normal buffer through its `CircularList.splice` operation. Before insertion it ensures xterm scrollback capacity can retain the server-advertised range. It then:

1. Inserts the page rows as one batch so marker insertion events shift existing markers.
2. Increases `ybase` by the inserted count.
3. Increases `ydisp` by the same count when the user is viewing history, preserving the visible top row; if the user is following live output, it keeps the viewport at the bottom.
4. Synchronizes the viewport scrollbar and refreshes affected rows.
5. Advances the loaded interval only after successful insertion.

Responses with an unexpected generation or noncontiguous range are discarded. A page failure clears only the pending request, leaving input and live output active so scrolling can retry.

Direct xterm internals were selected over a custom virtual renderer because they preserve the existing terminal interaction model and constrain the new surface area. The adapter will use narrow local structural types rather than spreading `any` casts through connection code. The package remains pinned to xterm 5.5 until adapter compatibility tests pass for an upgrade.

### Apply backpressure without pausing the PTY for history

Existing live-output flow control remains separate from history paging. The client permits only one history page request at a time, and the server caps page rows and encoded bytes. History page construction and transfer SHALL NOT send the existing global PAUSE command, because pausing the session would affect every attached client and discard PTY output under current session semantics.

## Risks / Trade-offs

- **[Private xterm APIs change between releases]** -> Pin xterm 5.5, isolate internals in `LazyScrollbackAddon`, and add tests for insertion, marker movement, resize, viewport synchronization, and all configured renderers.
- **[Server and client cell models encode attributes differently]** -> Define and round-trip test a small protocol-owned cell-run format, including default colors, indexed/RGB colors, wide cells, combining text, and wrap flags.
- **[Full reflow is CPU-intensive for large histories]** -> Perform it once per debounced resize, avoid browser replay cost, measure duration, and keep the previous generation active until the replacement snapshot is complete.
- **[Rapid resize can produce obsolete completed reflows]** -> Assign resize sequence numbers and publish only the newest requested dimensions; stale results are discarded before generation publication.
- **[History reaches xterm's configured capacity]** -> Size client scrollback from advertised retention bounds and test boundary insertion. If xterm rejects the required capacity, report a reduced oldest available row rather than repeatedly loading rows that are immediately trimmed.
- **[Retention eviction invalidates active history requests]** -> Advance the generation when eviction changes advertised coordinates and make stale-page rejection idempotent.
- **[Full reset conflicts with shell-authored OSC133R]** -> Reserve an explicit parameter for server full reset and retain ordinary marker-based erase semantics.
- **[Multiple clients request different sizes]** -> Preserve the existing session-wide PTY sizing policy: the accepted resize defines one shared generation and all clients receive the replacement layout.

## Migration Plan

1. Add protocol message types and backend metadata/page generation while retaining legacy full replay behind a compatibility branch.
2. Add the xterm adapter and negotiate lazy-history support during WebSocket initialization; upgraded clients use paging and older clients continue receiving full replay.
3. Enable generation invalidation and full resize reflow for negotiated clients, then exercise reconnect and resize end-to-end tests with large history.
4. Remove the legacy replay metadata and full-dump path after the bundled client is the only supported protocol consumer.

Rollback consists of disabling lazy-history negotiation and returning to the existing full replay path. No persisted data migration is required.