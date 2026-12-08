use std::num::NonZeroU16;

use crate::history::history_cell;
use crate::line_buf::LineBuf;
use crate::term::{
    compatible, mouse_encoding, mouse_tracking, screen_diff, snapshot, CanonicalScreen,
    ScreenFrame, ScreenSnapshot,
};
use crate::term::{
    ActiveScreen, ClipboardRequest, ColorQuery, CursorState, HistoryMetadata, HistoryPage,
    HistoryRequest, HistoryRow, SearchError, SearchErrorKind, SearchMatch, SearchRequest,
    SearchResults, TerminalModes, SEARCH_MATCH_LIMIT,
};

/// Server-side VT emulator state for screen dump on reconnect.
pub struct TermState {
    parser: vt100::Parser<TerminalCallbacks>,
    generation: u64,
    revision: u64,
    cols: u16,
    oldest_row: u64,
    screen_start: u64,
    end_row: u64,
    last_frame: Option<CanonicalScreen>,
    last_frame_revision: Option<u64>,
    force_snapshot: bool,
}

/// Smallest geometry the vt100 emulator can process: a single column or row
/// underflows in its wrap path (`grid.rs::col_wrap`), panicking the PTY reader
/// with the session map locked. Clients report 1×1 before their terminal is
/// laid out (a restored desktop workspace does exactly this), so every entry
/// point clamps to this floor.
pub(crate) const MIN_COLUMNS: u16 = 2;
pub(crate) const MIN_ROWS: u16 = 2;

#[cfg(test)]
pub(crate) fn test_parser(rows: u16, cols: u16, scrollback: usize) -> vt100::Parser {
    vt100::Parser::new(
        NonZeroU16::new(rows).unwrap(),
        NonZeroU16::new(cols).unwrap(),
        scrollback,
    )
}

#[derive(Default)]
struct TerminalCallbacks {
    title: Option<String>,
    clipboard_requests: Vec<ClipboardRequest>,
    color_queries: Vec<ColorQuery>,
}

impl vt100::Callbacks for TerminalCallbacks {
    fn set_window_title(&mut self, _: &mut vt100::Screen, _title: &[u8]) {
        self.title = Some(String::from_utf8_lossy(_title).into_owned())
    }

    fn copy_to_clipboard(&mut self, _: &mut vt100::Screen, selector: &[u8], data: &[u8]) {
        self.clipboard_requests.push(ClipboardRequest {
            selector: String::from_utf8_lossy(selector).into_owned(),
            data: Some(String::from_utf8_lossy(data).into_owned()),
        });
    }

    fn paste_from_clipboard(&mut self, _: &mut vt100::Screen, selector: &[u8]) {
        self.clipboard_requests.push(ClipboardRequest {
            selector: String::from_utf8_lossy(selector).into_owned(),
            data: None,
        });
    }

    fn unhandled_osc(&mut self, _: &mut vt100::Screen, params: &[&[u8]]) {
        // Dynamic color queries land here because vt100 has no notion of
        // terminals answering back. `OSC 4` may carry several
        // `index ; ?` pairs in one sequence.
        match params {
            [b"10", b"?"] => self.color_queries.push(ColorQuery::Foreground),
            [b"11", b"?"] => self.color_queries.push(ColorQuery::Background),
            [b"4", rest @ ..] => {
                for pair in rest.chunks_exact(2) {
                    let &[index, b"?"] = pair else { continue };
                    let digits = std::str::from_utf8(index).unwrap_or("");
                    if let Ok(index) = digits.parse::<u8>() {
                        self.color_queries.push(ColorQuery::Palette { index });
                    }
                }
            }
            _ => {}
        }
    }
}

impl TermState {
    pub fn new(rows: u16, cols: u16, scrollback_lines: usize) -> Self {
        let rows = rows.max(MIN_ROWS);
        let cols = cols.max(MIN_COLUMNS);
        Self {
            parser: vt100::Parser::new_with_callbacks(
                NonZeroU16::new(rows).unwrap(),
                NonZeroU16::new(cols).unwrap(),
                scrollback_lines,
                TerminalCallbacks::default(),
            ),
            generation: 0,
            revision: 0,
            cols,
            oldest_row: 0,
            screen_start: 0,
            end_row: u64::from(rows),
            last_frame: None,
            last_frame_revision: None,
            force_snapshot: false,
        }
    }

    pub fn feed(&mut self, data: &[u8]) {
        if data.is_empty() {
            return;
        }

        self.parser.process(data);
        self.revision = self.revision.wrapping_add(1);

        if !self.parser.screen().alternate_screen() {
            self.reset_history_coordinates();
        }
    }

    pub fn resize(&mut self, rows: u16, cols: u16) {
        let rows = rows.max(MIN_ROWS);
        let cols = cols.max(MIN_COLUMNS);
        self.parser.screen_mut().set_size(
            NonZeroU16::new(rows).unwrap(),
            NonZeroU16::new(cols).unwrap(),
        );
        self.generation = self.generation.wrapping_add(1);
        // The scrollback coordinates are otherwise only refreshed on the next
        // feed, so the metadata broadcast alongside the forced snapshot after
        // a resize would keep the pre-resize `end_row`/`screen_start`.
        self.reset_history_coordinates();
    }

    pub fn generation(&self) -> u64 {
        self.generation
    }

    pub fn invalidate(&mut self) {
        self.generation = self.generation.wrapping_add(1);
        self.revision = self.revision.wrapping_add(1);
        self.force_snapshot = true;
    }

    /// Drain OSC 52 clipboard requests captured since the last call.
    pub fn take_clipboard_requests(&mut self) -> Vec<ClipboardRequest> {
        std::mem::take(&mut self.parser.callbacks_mut().clipboard_requests)
    }

    /// Drain dynamic color queries (`OSC 10/11/4 ... ?`) captured since the
    /// last call.
    pub fn take_color_queries(&mut self) -> Vec<ColorQuery> {
        std::mem::take(&mut self.parser.callbacks_mut().color_queries)
    }

    pub fn metadata(&self) -> HistoryMetadata {
        let (rows, cols) = self.parser.screen().size();
        HistoryMetadata {
            generation: self.generation,
            revision: self.revision,
            columns: cols.get(),
            screen_start: self.screen_start,
            end_row: self.end_row,
            screen_rows: rows.get(),
            oldest_row: self.oldest_row,
        }
    }

    pub fn current_screen(&self) -> Vec<u8> {
        let mut screen = self.parser.screen().clone();
        screen.set_scrollback(0);
        screen.state_formatted().into_bytes()
    }

    pub fn history_page(&self, request: HistoryRequest) -> Option<HistoryPage> {
        let metadata = self.metadata();
        if request.generation != metadata.generation || request.before <= metadata.oldest_row {
            return None;
        }

        let end = request.before.min(metadata.screen_start);

        let start = end
            .saturating_sub(request.limit as u64)
            .max(metadata.oldest_row);
        if start >= end {
            return None;
        }

        let mut screen = self.parser.screen().clone();
        let scrollback_rows = usize::try_from(metadata.screen_start - metadata.oldest_row).ok()?;
        let screen_height = u64::from(metadata.screen_rows);

        let mut rows = Vec::with_capacity(usize::try_from(end - start).ok()?);
        let mut chunk_start = start;
        while chunk_start < end {
            let chunk_end = (chunk_start + screen_height).min(end);
            let local_chunk_start = usize::try_from(chunk_start - metadata.oldest_row).ok()?;
            screen.set_scrollback(scrollback_rows.saturating_sub(local_chunk_start));
            for row in chunk_start..chunk_end {
                let row_index = u16::try_from(row - chunk_start).ok()?;
                let mut cells = Vec::with_capacity(usize::from(metadata.columns));
                for col in 0..metadata.columns {
                    cells.push(history_cell(&screen, row_index, col));
                }
                rows.push(HistoryRow {
                    wrapped: screen.row_wrapped(row_index),
                    cells,
                });
            }
            chunk_start = chunk_end;
        }
        Some(HistoryPage {
            generation: metadata.generation,
            start,
            end,
            oldest_row: metadata.oldest_row,
            rows,
        })
    }

    /// Search the retained normal-buffer history (and the live screen when it
    /// is showing the normal buffer) for the request's query. Match rows use
    /// the same absolute display-row coordinates as history pages; columns
    /// and lengths are visible cell columns.
    pub fn search(&self, request: &SearchRequest) -> Result<SearchResults, SearchError> {
        self.search_with_limit(request, SEARCH_MATCH_LIMIT)
    }

    fn search_with_limit(
        &self,
        request: &SearchRequest,
        match_limit: usize,
    ) -> Result<SearchResults, SearchError> {
        if request.generation != self.generation {
            return Err(SearchError {
                id: request.id,
                generation: self.generation,
                kind: SearchErrorKind::StaleGeneration,
                message: "history generation is stale".to_string(),
            });
        }

        let metadata = self.metadata();
        let empty = || SearchResults {
            id: request.id,
            generation: metadata.generation,
            total: 0,
            truncated: false,
            matches: Vec::new(),
        };
        if request.query.is_empty() || metadata.end_row <= metadata.oldest_row {
            return Ok(empty());
        }

        let matcher = build_search_matcher(request).map_err(|message| SearchError {
            id: request.id,
            generation: metadata.generation,
            kind: SearchErrorKind::InvalidRegex,
            message,
        })?;

        // Alternate-buffer contents are never searchable. Worse, while the
        // alternate screen is active vt100's `set_scrollback` targets the
        // alternate grid (with no scrollback), so retained normal-buffer rows
        // cannot be indexed reliably at all — report no results.
        if self.parser.screen().alternate_screen() {
            return Ok(empty());
        }

        let mut screen = self.parser.screen().clone();
        let screen_height = u64::from(metadata.screen_rows.max(1));
        let scrollback_rows =
            usize::try_from(metadata.screen_start - metadata.oldest_row).unwrap_or(0);
        let live_end = metadata.end_row;

        let mut matches: Vec<SearchMatch> = Vec::new();
        let mut total: u64 = 0;
        let mut chunk_start = metadata.oldest_row;
        while chunk_start < live_end {
            let on_live_screen = chunk_start >= metadata.screen_start;
            let chunk_end = if on_live_screen {
                screen.set_scrollback(0);
                live_end
            } else {
                let local_chunk_start =
                    usize::try_from(chunk_start - metadata.oldest_row).unwrap_or(0);
                screen.set_scrollback(scrollback_rows.saturating_sub(local_chunk_start));
                (chunk_start + screen_height).min(metadata.screen_start)
            };
            for row in chunk_start..chunk_end {
                let local_row = u16::try_from(row - chunk_start).unwrap_or(0);
                scan_search_row(
                    &screen,
                    local_row,
                    row,
                    metadata.columns,
                    &matcher,
                    match_limit,
                    &mut matches,
                    &mut total,
                );
            }
            chunk_start = chunk_end;
        }

        let truncated = matches.len() < total as usize;
        Ok(SearchResults {
            id: request.id,
            generation: metadata.generation,
            total,
            truncated,
            matches,
        })
    }

    pub fn dump(&self) -> Vec<u8> {
        let mut screen = self.parser.screen().clone();
        screen.set_scrollback(usize::MAX);

        let mut dump = Vec::new();
        let (rows, _) = screen.size();
        let step = usize::from(rows.get());

        let mut offset = screen.scrollback();
        while offset > 0 {
            screen.set_scrollback(offset);
            dump.extend_from_slice(screen.contents_formatted().as_bytes());
            for _ in 0..step {
                dump.extend_from_slice(b"\r\n");
            }
            offset = offset.saturating_sub(step);
        }

        screen.set_scrollback(0);
        dump.extend_from_slice(screen.state_formatted().as_bytes());
        dump
    }

    pub fn rebuild_from_lines(
        &mut self,
        line_buf: &LineBuf,
        rows: u16,
        cols: u16,
        scrollback_lines: usize,
    ) {
        let generation = self.generation.wrapping_add(1);
        *self = Self::new(rows, cols, scrollback_lines);
        self.generation = generation;
        self.feed(&line_buf.read_all_bytes());
    }

    pub fn rebuild_from_dump(
        &mut self,
        dump: &[u8],
        rows: u16,
        cols: u16,
        scrollback_lines: usize,
    ) {
        self.rebuild(dump, rows, cols, scrollback_lines);
    }

    pub fn screen_snapshot(&self) -> ScreenSnapshot {
        let revision = self.last_frame_revision.unwrap_or(self.revision);
        snapshot(self.generation, revision, &self.capture_screen())
    }

    pub fn take_screen_frame(&mut self) -> Option<ScreenFrame> {
        let current = self.capture_screen();
        let previous = self.last_frame.as_ref();
        if !self.force_snapshot && previous.is_some_and(|previous| previous == &current) {
            return None;
        }

        let revision = self.revision;
        let base_revision = self.last_frame_revision.unwrap_or(revision);
        let snapshot = snapshot(self.generation, revision, &current);
        let frame = match previous {
            Some(previous)
                if !self.force_snapshot
                    && compatible(previous, &current)
                    && screen_diff(
                        self.generation,
                        base_revision,
                        revision,
                        previous,
                        &current,
                    )
                    .to_binary()
                    .len()
                        < snapshot.to_binary().len() =>
            {
                ScreenFrame::Diff(screen_diff(
                    self.generation,
                    base_revision,
                    revision,
                    previous,
                    &current,
                ))
            }
            _ => ScreenFrame::Snapshot(snapshot),
        };

        self.last_frame = Some(current);
        self.last_frame_revision = Some(revision);
        self.force_snapshot = false;

        Some(frame)
    }

    fn reset_history_coordinates(&mut self) {
        let (rows, _) = self.parser.screen().size();
        self.oldest_row = 0;
        self.screen_start = self.scrollback_rows();
        self.end_row = self.screen_start.saturating_add(u64::from(rows.get()))
    }

    fn scrollback_rows(&self) -> u64 {
        let mut screen = self.parser.screen().clone();
        screen.set_scrollback(usize::MAX);
        screen.scrollback() as u64
    }

    fn capture_screen(&self) -> CanonicalScreen {
        let screen = self.parser.screen();
        let (screen_rows, columns) = screen.size();
        let (screen_rows, columns) = (screen_rows.get(), columns.get());
        let mut rows = Vec::with_capacity(usize::from(columns));
        for row in 0..screen_rows {
            let mut cells = Vec::with_capacity(usize::from(columns));
            for column in 0..columns {
                cells.push(history_cell(screen, row, column));
            }
            rows.push(HistoryRow {
                wrapped: screen.row_wrapped(row),
                cells,
            })
        }
        let postion = screen.cursor_position();
        CanonicalScreen {
            active_screen: if screen.alternate_screen() {
                ActiveScreen::Alternate
            } else {
                ActiveScreen::Normal
            },
            screen_rows,
            columns,
            screen: rows,
            cursor: CursorState {
                row: postion.0,
                column: postion.1,
                visible: !screen.hide_cursor(),
            },
            modes: TerminalModes {
                application_cursor: screen.application_cursor(),
                application_keypad: screen.application_keypad(),
                insert_mode: false,
                origin_mode: false,
                wraparound: true,
                bracketed_paste: screen.bracketed_paste(),
                mouse_tracking: mouse_tracking(screen.mouse_protocol_mode()),
                mouse_encoding: mouse_encoding(screen.mouse_protocol_encoding()),
            },
            title: self.parser.callbacks().title.clone(),
        }
    }

    fn rebuild(&mut self, data: &[u8], rows: u16, cols: u16, scrollback_lines: usize) {
        let generation = self.generation.wrapping_add(1);
        let revision = self.revision.wrapping_add(1);
        let title = self.parser.callbacks().title.clone();
        *self = Self::new(rows, cols, scrollback_lines);
        self.generation = generation;
        self.revision = revision;
        self.parser.callbacks_mut().title = title;
        self.parser.process(data);
        self.reset_history_coordinates();
        self.force_snapshot = true;
    }
}

// ---- find in retained history -------------------------------------------

enum SearchMatcher {
    /// Case-insensitive mode lowercases both sides; `whole_word` compares
    /// neighbors of the (folded) haystack, which preserves word/number
    /// status under lowercasing.
    Literal {
        needle: Vec<char>,
        folded: bool,
        whole_word: bool,
    },
    Regex(regex::Regex),
}

fn build_search_matcher(request: &SearchRequest) -> Result<SearchMatcher, String> {
    if request.regex {
        // `\b` is Unicode-aware under the default (?u) flag; wrapping the
        // user pattern in a non-capturing group keeps alternations intact.
        let pattern = if request.whole_word {
            format!(r"\b(?:{})\b", request.query)
        } else {
            request.query.clone()
        };
        regex::RegexBuilder::new(&pattern)
            .case_insensitive(!request.case_sensitive)
            .build()
            .map(SearchMatcher::Regex)
            .map_err(|err| err.to_string())
    } else {
        Ok(SearchMatcher::Literal {
            needle: fold_query(&request.query, !request.case_sensitive),
            folded: !request.case_sensitive,
            whole_word: request.whole_word,
        })
    }
}

fn fold_query(s: &str, lowercase: bool) -> Vec<char> {
    if lowercase {
        s.to_lowercase().chars().collect()
    } else {
        s.chars().collect()
    }
}

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

impl SearchMatcher {
    /// Spans as exclusive char-index ranges into `text`.
    fn find_spans(&self, text: &str) -> Vec<(usize, usize)> {
        match self {
            SearchMatcher::Literal {
                needle,
                folded,
                whole_word,
            } => {
                let hay = fold_query(text, *folded);
                let n = needle.len();
                let mut spans = Vec::new();
                if n == 0 || hay.len() < n {
                    return spans;
                }
                let mut i = 0;
                while i + n <= hay.len() {
                    if hay[i..i + n] == needle[..] {
                        let starts_word = i == 0 || !is_word_char(hay[i - 1]);
                        let ends_word = i + n == hay.len() || !is_word_char(hay[i + n]);
                        if !*whole_word || (starts_word && ends_word) {
                            spans.push((i, i + n));
                            i += n; // non-overlapping matches, like common find UIs
                            continue;
                        }
                    }
                    i += 1;
                }
                spans
            }
            SearchMatcher::Regex(re) => {
                let byte_starts: Vec<usize> = text.char_indices().map(|(byte, _)| byte).collect();
                let mut spans = Vec::new();
                for m in re.find_iter(text) {
                    if m.is_empty() {
                        continue;
                    }
                    let start = byte_starts
                        .partition_point(|byte| *byte <= m.start())
                        .saturating_sub(1);
                    let end = byte_starts.partition_point(|byte| *byte < m.end());
                    spans.push((start, end.max(start + 1)));
                }
                spans
            }
        }
    }
}

/// Render one display row to its searchable text plus a char -> (start_col,
/// column span) map. Untouched cells count as spaces (their visible value);
/// wide-character continuation cells are skipped so spans stay aligned with
/// visible columns.
fn row_search_text(screen: &vt100::Screen, row_index: u16, cols: u16) -> (String, Vec<(u16, u16)>) {
    let mut text = String::with_capacity(usize::from(cols));
    let mut map: Vec<(u16, u16)> = Vec::with_capacity(usize::from(cols));
    let mut col = 0u16;
    while col < cols {
        let Some(cell) = screen.cell(row_index, col) else {
            break;
        };
        if cell.is_wide_continuation() {
            col += 1;
            continue;
        }
        let contents = cell.contents();
        if contents.is_empty() {
            text.push(' ');
            map.push((col, 1));
            col += 1;
        } else {
            let span = if cell.is_wide() { 2 } else { 1 };
            for _ in contents.chars() {
                map.push((col, span));
            }
            text.push_str(contents);
            col += span;
        }
    }
    (text, map)
}

fn scan_search_row(
    screen: &vt100::Screen,
    local_row: u16,
    absolute_row: u64,
    cols: u16,
    matcher: &SearchMatcher,
    match_limit: usize,
    matches: &mut Vec<SearchMatch>,
    total: &mut u64,
) {
    let (text, map) = row_search_text(screen, local_row, cols);
    for (start_char, end_char) in matcher.find_spans(&text) {
        let Some(&(col, _)) = map.get(start_char) else {
            continue;
        };
        let Some(&(last_col, last_span)) = map.get(end_char.saturating_sub(1)) else {
            continue;
        };
        *total += 1;
        if matches.len() < match_limit {
            matches.push(SearchMatch {
                row: absolute_row,
                col,
                len: last_col + last_span - col,
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::term::TerminalColor;

    #[test]
    fn dump_contains_text() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"hello");
        let dump = term.dump();
        assert!(String::from_utf8_lossy(&dump).contains("hello"));
    }

    #[test]
    fn dump_restores_sgr() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"\x1b[31mRED\x1b[m");
        let dump = term.dump();
        let s = String::from_utf8_lossy(&dump);
        assert!(s.contains("RED"));
        assert!(s.contains("\x1b[31m") || s.contains("\x1b[38;"));
    }

    #[test]
    fn osc52_copy_and_query_are_captured() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"\x1b]52;c;aGVsbG8=\x07");
        term.feed(b"\x1b]52;p;?\x1b\\");

        let requests = term.take_clipboard_requests();
        assert_eq!(
            requests,
            vec![
                ClipboardRequest {
                    selector: "c".to_string(),
                    data: Some("aGVsbG8=".to_string()),
                },
                ClipboardRequest {
                    selector: "p".to_string(),
                    data: None,
                },
            ]
        );
        // Drained: a second take is empty.
        assert!(term.take_clipboard_requests().is_empty());
    }

    #[test]
    fn osc52_invalid_selector_or_payload_is_not_captured() {
        let mut term = TermState::new(24, 80, 1000);
        // 'z' is outside vt100's clipboard selector set, trailing garbage in
        // the payload is not valid base64: both parse as unhandled OSC.
        term.feed(b"\x1b]52;z;aGVsbG8=\x07");
        term.feed(b"\x1b]52;c;**=**\x07");

        assert!(term.take_clipboard_requests().is_empty());
    }

    #[test]
    fn dynamic_color_queries_are_captured() {
        use crate::term::ColorQuery;

        // BEL- and ST-terminated forms, plus a multi-pair OSC 4.
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"\x1b]10;?\x07\x1b]11;?\x1b\\");
        term.feed(b"\x1b]4;0;?\x07\x1b]4;1;?;2;?\x07\x1b]4;x;?\x07");

        assert_eq!(
            term.take_color_queries(),
            vec![
                ColorQuery::Foreground,
                ColorQuery::Background,
                ColorQuery::Palette { index: 0 },
                ColorQuery::Palette { index: 1 },
                ColorQuery::Palette { index: 2 },
            ]
        );
        // Drained: a second take is empty.
        assert!(term.take_color_queries().is_empty());
    }

    #[test]
    fn osc_color_sets_are_not_queries() {
        // Color-change OSCs (set, not query) must not be relayed.
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"\x1b]10;#ffffff\x07\x1b]11;rgb:0000/0000/0000\x07\x1b]4;0;#000000\x07");
        assert!(term.take_color_queries().is_empty());
    }

    #[test]
    fn dump_cursor_position() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"abc\x1b[5;10H");
        let dump = term.dump();
        let s = String::from_utf8_lossy(&dump);
        assert!(s.contains("abc"));
        assert!(s.contains("5;10") || s.contains("5;10H"));
    }

    #[test]
    fn resize_updates_grid() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"hello");
        term.resize(40, 120);
        term.feed(b"\n");
        let dump = term.dump();
        assert!(String::from_utf8_lossy(&dump).contains("hello"));
    }

    #[test]
    fn resize_recomputes_history_coordinates() {
        let mut term = TermState::new(3, 20, 100);
        for i in 0..8 {
            term.feed(format!("line-{i}\r\n").as_bytes());
        }
        let before = term.metadata();
        assert_eq!(
            before.end_row,
            before.screen_start + u64::from(before.screen_rows)
        );

        // Growing the viewport must not leave `end_row` anchored to the
        // pre-resize row count; clients derive their buffer capacity from it.
        term.resize(8, 20);
        let meta = term.metadata();
        assert_eq!(meta.screen_rows, 8);
        assert_eq!(
            meta.end_row,
            meta.screen_start + u64::from(meta.screen_rows)
        );
    }

    #[test]
    fn rebuild_from_lines_matches_incremental() {
        let mut line_buf = LineBuf::new(1000);
        line_buf.write(b"\x1b[31mRED\x1b[m\nGREEN\n");

        let mut incremental = TermState::new(24, 80, 1000);
        incremental.feed(&line_buf.read_all_bytes());

        let mut rebuilt = TermState::new(24, 80, 1000);
        rebuilt.rebuild_from_lines(&line_buf, 24, 80, 1000);

        assert_eq!(incremental.dump(), rebuilt.dump());
    }

    #[test]
    fn state_formatted_starts_with_clear() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"test\n");
        let dump = term.dump();
        assert!(dump.starts_with(b"\x1b") || dump.contains(&b'J'));
    }

    #[test]
    fn history_page_returns_bounded_rows() {
        let mut term = TermState::new(3, 20, 100);
        for i in 0..8 {
            term.feed(format!("line-{i}\r\n").as_bytes());
        }
        let metadata = term.metadata();
        let page = term
            .history_page(HistoryRequest {
                generation: metadata.generation,
                before: metadata.screen_start,
                limit: 2,
            })
            .unwrap();
        assert_eq!(page.end - page.start, 2);
        assert_eq!(page.rows.len(), 2);
        assert!(page
            .rows
            .iter()
            .all(|row| row.cells.len() == usize::from(metadata.columns)));
    }

    #[test]
    fn resize_restore_diff_reemits_stale_tail() {
        let mut term = TermState::new(2, 10, 100);
        term.feed(b"abcdefghij");
        assert!(term.take_screen_frame().is_some());

        // Shrink and restore without emitting a frame in between: geometry is
        // compatible again, so the stale tail must arrive as diff runs.
        term.resize(2, 5);
        term.resize(2, 10);
        let frame = term.take_screen_frame().expect("frame after restore");
        let diff = match frame {
            ScreenFrame::Diff(diff) => diff,
            other => panic!("expected diff, got {other:?}"),
        };

        let run = diff
            .cell_runs
            .iter()
            .find(|r| r.row == 0)
            .expect("row 0 run");
        assert_eq!(run.column, 5);
        assert!(run.cells.iter().all(|c| c.stale));
        let text: String = run.cells.iter().map(|c| c.text.as_str()).collect();
        assert_eq!(text, "fghij");
        // The fresh head is unchanged and must not be re-emitted.
        assert!(diff.cell_runs.iter().all(|r| r.row != 0 || r.column >= 5));
    }

    #[test]
    fn history_page_at_restored_width_carries_stale_flags() {
        let mut term = TermState::new(2, 10, 100);
        term.feed(b"abcdefghij");
        term.resize(2, 5);
        term.resize(2, 10);
        // Scroll the wide row into retained history.
        term.feed(b"\r\n\r\n\r\n");

        let metadata = term.metadata();
        assert_eq!(metadata.columns, 10);
        let page = term
            .history_page(HistoryRequest {
                generation: metadata.generation,
                before: metadata.screen_start,
                limit: 10,
            })
            .unwrap();
        let row = page
            .rows
            .iter()
            .find(|row| row.cells.iter().any(|c| c.text == "a"))
            .expect("wide row in history");
        assert_eq!(row.cells.len(), 10);
        let text: String = row.cells.iter().map(|c| c.text.as_str()).collect();
        assert_eq!(text, "abcdefghij");
        for (col, cell) in row.cells.iter().enumerate() {
            assert_eq!(cell.stale, col >= 5, "col {col}");
        }
    }

    #[test]
    fn stale_history_page_is_rejected() {
        let term = TermState::new(3, 20, 100);
        assert!(term
            .history_page(HistoryRequest {
                generation: 99,
                before: 1,
                limit: 1,
            })
            .is_none());
    }

    #[test]
    fn rebuild_reflows_retained_text_at_new_width() {
        let mut line_buf = LineBuf::new(100);
        line_buf.write(b"abcdefgh\n");

        let mut term = TermState::new(3, 8, 100);
        term.rebuild_from_lines(&line_buf, 3, 2, 100);
        let dump = term.dump();
        let mut rebuilt = test_parser(3, 2, 100);
        rebuilt.process(&dump);

        let rendered = String::from_utf8_lossy(&dump);
        assert!(rendered.contains('a'));
        assert!(rendered.contains('h'));
        assert_eq!(term.metadata().columns, 2);
    }

    #[test]
    fn current_screen_restores_cursor_and_attributes() {
        let mut term = TermState::new(3, 8, 100);
        term.feed(b"\x1b[31mred\x1b[2;1Hcursor");
        let mut rebuilt = test_parser(3, 8, 100);
        rebuilt.process(&term.current_screen());

        assert!(rebuilt.screen().contents().contains("red"));
        assert!(rebuilt.screen().contents().contains("cursor"));
        assert_eq!(rebuilt.screen().cursor_position(), (1, 6));
    }

    #[test]
    fn sgr_256_colors_are_extracted() {
        // Semicolon 256-color form must parse into indexed colors.
        let mut term = TermState::new(3, 10, 100);
        term.feed(b"\x1b[38;5;242mX\x1b[48;5;196mY\x1b[0mZ");
        let snap = term.screen_snapshot();
        let cells = &snap.screen[0].cells;
        assert_eq!(cells[0].text, "X");
        assert_eq!(cells[0].fg, TerminalColor::Indexed(242));
        assert_eq!(cells[1].fg, TerminalColor::Indexed(242));
        assert_eq!(cells[1].bg, TerminalColor::Indexed(196));
        assert_eq!(cells[2].fg, TerminalColor::Named(0));
        assert_eq!(cells[2].bg, TerminalColor::Named(0));
    }

    #[test]
    fn sgr_256_colors_survive_reserialize() {
        // Reconnect paths re-serialize the screen (`current_screen` for lazy
        // clients, `dump` for legacy ones); the 256-color SGR must survive.
        let mut term = TermState::new(2, 10, 100);
        term.feed(b"\x1b[38;5;242mgray\x1b[0m");

        let mut lazy = test_parser(2, 10, 100);
        lazy.process(&term.current_screen());
        assert_eq!(
            lazy.screen().cell(0, 0).unwrap().fgcolor(),
            vt100::Color::Idx(242),
            "current_screen: {:?}",
            String::from_utf8_lossy(&term.current_screen())
        );

        let mut legacy = test_parser(2, 10, 100);
        legacy.process(&term.dump());
        assert_eq!(
            legacy.screen().cell(0, 0).unwrap().fgcolor(),
            vt100::Color::Idx(242),
            "dump: {:?}",
            String::from_utf8_lossy(&term.dump())
        );
    }

    #[test]
    fn sgr_256_colors_reach_binary_frame_bytes() {
        // The wire bytes must tag fg as Indexed(242)/bg as Indexed(196); the
        // frontend regression test decodes these exact payloads.
        let mut term = TermState::new(2, 10, 100);
        term.feed(b"\x1b[38;5;242mX\x1b[48;5;196mY\x1b[0mZ");
        let frame = term.take_screen_frame().expect("snapshot frame");
        let snapshot = match frame {
            ScreenFrame::Snapshot(snapshot) => snapshot,
            _ => panic!("expected snapshot"),
        };
        let bytes = snapshot.to_binary();

        // Decoding must round-trip the colors back.
        let decoded = ScreenSnapshot::from_binary(&bytes).unwrap();
        let cells = &decoded.screen[0].cells;
        assert_eq!(cells[0].fg, TerminalColor::Indexed(242));
        assert_eq!(cells[1].bg, TerminalColor::Indexed(196));
        // [tag=1 (Indexed), 0xF2 (242)] must appear verbatim in the payload.
        assert!(bytes.windows(2).any(|w| w == [1, 242]), "{bytes:?}");
        assert!(bytes.windows(2).any(|w| w == [1, 196]), "{bytes:?}");

        // A diff introducing the same cells carries the colors as well.
        let mut term = TermState::new(2, 10, 100);
        term.feed(b"\r");
        assert!(term.take_screen_frame().is_some());
        term.feed(b"\x1b[38;5;242mX\x1b[48;5;196mY\x1b[0mZ");
        let frame = term.take_screen_frame().expect("diff frame");
        let diff = match frame {
            ScreenFrame::Diff(diff) => diff,
            other => panic!("expected diff, got {other:?}"),
        };
        let bytes = diff.to_binary();
        let decoded = crate::term::ScreenDiff::from_binary(&bytes).unwrap();
        let run = decoded.cell_runs.iter().find(|run| run.row == 0).unwrap();
        assert_eq!(run.cells[0].fg, TerminalColor::Indexed(242));
        assert_eq!(run.cells[1].bg, TerminalColor::Indexed(196));
    }

    #[test]
    fn sgr_256_bg_colors_are_extracted() {
        // `ESC[48;5;17m` — a background palette index in the 16..232 range
        // (neither basic nor bright) must stay indexed all the way through.
        let mut term = TermState::new(2, 10, 100);
        term.feed(b"\x1b[48;5;17mX\x1b[0m");
        let snap = term.screen_snapshot();
        assert_eq!(snap.screen[0].cells[0].text, "X");
        assert_eq!(snap.screen[0].cells[0].bg, TerminalColor::Indexed(17));
        assert_eq!(snap.screen[0].cells[0].fg, TerminalColor::Named(0));

        // Wire bytes carry [tag=1 (Indexed), 17] in the bg slot.
        let snapshot = match term.take_screen_frame().expect("snapshot") {
            ScreenFrame::Snapshot(snapshot) => snapshot,
            _ => panic!("expected snapshot"),
        };
        let bytes = snapshot.to_binary();
        let decoded = ScreenSnapshot::from_binary(&bytes).unwrap();
        assert_eq!(decoded.screen[0].cells[0].bg, TerminalColor::Indexed(17));
        assert!(bytes.windows(2).any(|w| w == [1, 17]), "{bytes:?}");

        // Reconnect re-serialization keeps it (via `48;5;17`, since 17 >= 16
        // is neither a basic nor a bright color).
        let mut lazy = test_parser(2, 10, 100);
        lazy.process(&term.current_screen());
        assert_eq!(
            lazy.screen().cell(0, 0).unwrap().bgcolor(),
            vt100::Color::Idx(17),
            "current_screen: {:?}",
            String::from_utf8_lossy(&term.current_screen())
        );
        let mut legacy = test_parser(2, 10, 100);
        legacy.process(&term.dump());
        assert_eq!(
            legacy.screen().cell(0, 0).unwrap().bgcolor(),
            vt100::Color::Idx(17),
            "dump: {:?}",
            String::from_utf8_lossy(&term.dump())
        );

        // Diff frames introducing such a cell carry it too.
        let mut term = TermState::new(2, 10, 100);
        term.feed(b"\r");
        assert!(term.take_screen_frame().is_some());
        term.feed(b"\x1b[48;5;17mX\x1b[0m");
        let diff = match term.take_screen_frame().expect("diff") {
            ScreenFrame::Diff(diff) => diff,
            other => panic!("expected diff, got {other:?}"),
        };
        let decoded = crate::term::ScreenDiff::from_binary(&diff.to_binary()).unwrap();
        let run = decoded.cell_runs.iter().find(|run| run.row == 0).unwrap();
        assert_eq!(run.cells[0].bg, TerminalColor::Indexed(17));
    }

    /// Regression test: pi's user-message draw emits a full-width bg pad,
    /// a stray BEL (OSC terminator), an EL erase of the target row, then the
    /// message text with bg (`say hello`) and a trailing pad before `SGR 49`.
    /// `history_cell` must report `Indexed(17)` for every painted cell of the
    /// message row (and the BCE-erased cells around it).
    #[test]
    fn pi_user_message_bg_is_extracted() {
        use crate::history::history_cell;

        for cols in [143u16, 160, 162, 80] {
            for busy in [false, true] {
                let mut term = TermState::new(24, cols, 1000);
                if busy {
                    for i in 0..23 {
                        term.feed(format!("line{i}\n").as_bytes());
                    }
                }
                term.feed(b"\x1b[48;5;17m");
                term.feed(b"\x07\x1b[17;1H\x1b[2K");
                term.feed(b"\x1b[48;5;17m \x1b[39m");
                term.feed(b"say hello");
                term.feed(b"\x1b[49m\x1b[0m");

                let screen = term.parser.screen();
                let (rows, vendor_cols) = screen.size();
                assert_eq!(rows.get(), 24);
                assert_eq!(vendor_cols.get(), cols);

                // 1-based row 17 == index 16.
                let mut text = String::new();
                let mut painted = 0usize;
                let mut unstyled: Vec<(u16, String, TerminalColor)> = Vec::new();
                for col in 0..cols {
                    let cell = history_cell(screen, 16, col);
                    text.push_str(&cell.text);
                    if cell.bg == TerminalColor::Indexed(17) {
                        painted += 1;
                    }
                    if !cell.text.is_empty() && cell.bg != TerminalColor::Indexed(17) {
                        unstyled.push((col, cell.text, cell.bg));
                    }
                }
                assert!(
                    unstyled.is_empty(),
                    "row 17 has painted cells without bg 17 at cols={cols} busy={busy}: {unstyled:?}"
                );
                assert!(
                    painted == cols as usize,
                    "no bg 17 anywhere on row 17 at cols={cols} busy={busy}, only {painted} painted: {text:?}"
                );
                assert!(
                    text.trim_end().contains("say hello"),
                    "message text missing at cols={cols} busy={busy}: {text:?}"
                );
            }
        }
    }

    #[test]
    fn wide_continuation_mirrors_bg_color() {
        // vt100 stores the continuation cell of a wide character with
        // default attributes; extraction must mirror the lead cell so the
        // background spans both columns.
        let mut term = TermState::new(3, 10, 100);
        term.feed("\x1b[44m中x\x1b[m".as_bytes());
        let snap = term.screen_snapshot();
        let cells = &snap.screen[0].cells;
        assert!(cells[1].wide_continuation);
        assert_eq!(cells[0].bg, TerminalColor::Indexed(4));
        assert_eq!(cells[1].bg, cells[0].bg);
        assert_eq!(cells[2].bg, TerminalColor::Indexed(4));

        // Same for scrolled-off lines served via history pages.
        let mut term = TermState::new(3, 10, 100);
        for i in 0..6 {
            term.feed(format!("\x1b[42m中{i}\x1b[m\r\n").as_bytes());
        }
        let metadata = term.metadata();
        let page = term
            .history_page(HistoryRequest {
                generation: metadata.generation,
                before: metadata.screen_start,
                limit: 1,
            })
            .unwrap();
        let cells = &page.rows[0].cells;
        assert!(cells[1].wide_continuation);
        assert_eq!(cells[0].bg, TerminalColor::Indexed(2));
        assert_eq!(cells[1].bg, cells[0].bg);
    }

    #[test]
    fn replay_dump_restores_scrollback_and_current_screen() {
        let mut term = TermState::new(3, 20, 100);
        for i in 0..8 {
            term.feed(format!("line-{i}\r\n").as_bytes());
        }
        term.feed(b"current");

        let dump = term.dump();
        let mut client = test_parser(3, 20, 100);
        client.process(&dump);

        let current = client.screen().contents();
        assert!(current.contains("current"));

        client.screen_mut().set_scrollback(usize::MAX);
        let oldest = client.screen().contents();
        assert!(oldest.contains("line-0"), "{oldest:?}");
    }
}

#[cfg(test)]
mod mouse_mode_probe {
    use super::*;

    fn frame_modes(frame: &ScreenFrame) -> &TerminalModes {
        match frame {
            ScreenFrame::Diff(diff) => &diff.modes,
            ScreenFrame::Snapshot(snapshot) => &snapshot.modes,
        }
    }

    #[test]
    fn decset_1002_and_1006_reach_frame_modes() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"\x1b[?1002h\x1b[?1006h");
        let frame = term.take_screen_frame().expect("frame expected");
        assert_eq!(frame_modes(&frame).mouse_tracking, 1002);
        assert_eq!(frame_modes(&frame).mouse_encoding, 1006);
    }

    #[test]
    fn decreset_1006_clears_frame_encoding() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"\x1b[?1002h\x1b[?1006h");
        let _ = term.take_screen_frame();
        term.feed(b"\x1b[?1006l");
        let frame = term.take_screen_frame().expect("frame expected");
        assert_eq!(frame_modes(&frame).mouse_encoding, 0);
        assert_eq!(frame_modes(&frame).mouse_tracking, 1002);
    }

    #[test]
    fn decreset_1003_clears_frame_tracking() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"\x1b[?1003h\x1b[?1006h");
        let _ = term.take_screen_frame();
        term.feed(b"\x1b[?1003l");
        let frame = term.take_screen_frame().expect("frame expected");
        assert_eq!(frame_modes(&frame).mouse_tracking, 0);
        assert_eq!(frame_modes(&frame).mouse_encoding, 1006);
    }
}

#[cfg(test)]
mod history_search {
    use super::*;

    fn request(term: &TermState, query: &str) -> SearchRequest {
        SearchRequest {
            id: 1,
            generation: term.generation(),
            query: query.to_string(),
            case_sensitive: false,
            whole_word: false,
            regex: false,
        }
    }

    fn rows(results: &SearchResults) -> Vec<(u64, u16, u16)> {
        results
            .matches
            .iter()
            .map(|m| (m.row, m.col, m.len))
            .collect()
    }

    #[test]
    fn literal_search_is_case_insensitive_by_default() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"Error during build\r\nerror: failed\r\n");

        let results = term.search(&request(&term, "error")).expect("search ok");
        assert_eq!(results.total, 2);
        assert_eq!(rows(&results), vec![(0, 0, 5), (1, 0, 5)]);
    }

    #[test]
    fn literal_search_honors_case_sensitivity() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"Error ERROR error\r\n");

        let mut req = request(&term, "error");
        req.case_sensitive = true;
        let results = term.search(&req).expect("search ok");
        assert_eq!(rows(&results), vec![(0, 12, 5)]);
    }

    #[test]
    fn whole_word_skips_embedded_matches() {
        let mut term = TermState::new(24, 80, 1000);
        // "err" inside "error" and "interrogative" is not whole-word; the
        // trailing standalone "err" (column 20) is.
        term.feed(b"error interrogative err\r\n");

        let mut req = request(&term, "err");
        req.whole_word = true;
        let results = term.search(&req).expect("search ok");
        assert_eq!(rows(&results), vec![(0, 20, 3)]);
    }

    #[test]
    fn whole_word_counts_cjk_neighbors_as_word_chars() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed("错err误 err!".as_bytes());
        term.feed(b"\r\n");

        let mut req = request(&term, "err");
        req.whole_word = true;
        let results = term.search(&req).expect("search ok");
        // Only the standalone "err!" (CJK on both sides blocks the first;
        // 错 and 误 each span two columns, so "err!" starts at column 8).
        assert_eq!(rows(&results), vec![(0, 8, 3)]);
    }

    #[test]
    fn regex_search_supports_patterns() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"client Error: 42\r\nclient err: 7\r\n");

        let mut req = request(&term, r"error:\s*\d+");
        req.regex = true;
        let results = term.search(&req).expect("search ok");
        assert_eq!(rows(&results), vec![(0, 7, 9)]);

        // Same pattern, case-sensitive: "Error" no longer matches.
        req.case_sensitive = true;
        let results = term.search(&req).expect("search ok");
        assert_eq!(results.total, 0);
        assert!(results.matches.is_empty());
    }

    #[test]
    fn invalid_regex_is_a_typed_error_not_a_panic() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"anything\r\n");

        let mut req = request(&term, "(unclosed");
        req.regex = true;
        let err = term.search(&req).expect_err("must fail");
        assert_eq!(err.kind, SearchErrorKind::InvalidRegex);
        assert!(!err.message.is_empty());
        assert_eq!(err.generation, term.generation());
    }

    #[test]
    fn match_columns_track_wide_and_combining_cells() {
        let mut term = TermState::new(24, 80, 1000);
        // "你好 world" then "e<combining accent>x" on the next row.
        term.feed("你好 world\r\ne\u{301}x\r\n".as_bytes());

        let results = term.search(&request(&term, "world")).expect("search ok");
        assert_eq!(rows(&results), vec![(0, 5, 5)]);

        let results = term.search(&request(&term, "你好")).expect("search ok");
        assert_eq!(rows(&results), vec![(0, 0, 4)]);

        // Combining cluster occupies one column; "x" lands on column 1.
        let results = term.search(&request(&term, "x")).expect("search ok");
        assert_eq!(rows(&results), vec![(1, 1, 1)]);
        let results = term.search(&request(&term, "e\u{301}")).expect("search ok");
        assert_eq!(rows(&results), vec![(1, 0, 1)]);
    }

    #[test]
    fn search_covers_history_rows_not_yet_paged_to_client() {
        let mut term = TermState::new(4, 80, 1000);
        // More lines than the screen height: the first rows live only in
        // retained scrollback (client typically holds none of them initially).
        for row in 0..20 {
            term.feed(format!("line {:02} needle{}\r\n", row, row % 3).as_bytes());
        }

        let results = term.search(&request(&term, "needle0")).expect("search ok");
        assert_eq!(results.total, 7);
        // Row ids are absolute display rows, history order ascending.
        let rs: Vec<u64> = results.matches.iter().map(|m| m.row).collect();
        assert_eq!(rs, vec![0, 3, 6, 9, 12, 15, 18]);
    }

    #[test]
    fn results_are_capped_and_marked_truncated() {
        let mut term = TermState::new(4, 80, 1000);
        for _ in 0..6 {
            term.feed(b"a a\r\n");
        }

        let results = term
            .search_with_limit(&request(&term, "a"), 5)
            .expect("search ok");
        assert_eq!(results.total, 12);
        assert_eq!(results.matches.len(), 5);
        assert!(results.truncated);
    }

    #[test]
    fn stale_generation_is_rejected_with_current_generation() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"hello\r\n");
        let mut req = request(&term, "hello");
        term.invalidate(); // resize/reset bumps generation
        let err = term.search(&req).expect_err("stale generation must fail");
        assert_eq!(err.kind, SearchErrorKind::StaleGeneration);
        assert_eq!(err.generation, term.generation());

        // New generation searches fine.
        req.generation = term.generation();
        assert_eq!(term.search(&req).expect("search ok").total, 1);
    }

    #[test]
    fn empty_query_yields_empty_results() {
        let mut term = TermState::new(24, 80, 1000);
        term.feed(b"hello\r\n");
        let results = term.search(&request(&term, "")).expect("search ok");
        assert_eq!(results.total, 0);
        assert!(results.matches.is_empty());
    }

    #[test]
    fn alternate_screen_mode_reports_no_matches() {
        let mut term = TermState::new(4, 80, 1000);
        // Build retained scrollback (8 rows on a 4-row screen).
        for row in 0..12 {
            term.feed(format!("history {:02} keyword{}\r\n", row, row).as_bytes());
        }
        let before = term.search(&request(&term, "keyword7")).expect("search ok");
        assert_eq!(before.total, 1);

        term.feed(b"\x1b[?1049h"); // to alternate screen
        term.feed(b"alt-only\r\n");

        // While a full-screen app owns the screen, search reports nothing:
        // neither alt-buffer contents nor (unreachable) normal-buffer rows.
        let results = term.search(&request(&term, "alt-only")).expect("search ok");
        assert_eq!(results.total, 0);
        let results = term.search(&request(&term, "keyword7")).expect("search ok");
        assert_eq!(results.total, 0);

        // Back on the normal screen, history is searchable again.
        term.feed(b"\x1b[?1049l");
        let results = term.search(&request(&term, "keyword7")).expect("search ok");
        assert_eq!(results.total, 1);
    }
}
