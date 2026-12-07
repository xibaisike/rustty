use serde::{Deserialize, Serialize};

use crate::{
    encode::{decode_color, decode_u16, decode_varint, encode_color, encode_u16, encode_varint},
    term::TerminalColor,
};

pub fn mouse_tracking(mode: vt100::MouseProtocolMode) -> u16 {
    match mode {
        vt100::MouseProtocolMode::None => 0,
        vt100::MouseProtocolMode::Press => 9,
        vt100::MouseProtocolMode::PressRelease => 1000,
        vt100::MouseProtocolMode::ButtonMotion => 1002,
        vt100::MouseProtocolMode::AnyMotion => 1003,
    }
}

pub fn mouse_encoding(encoding: vt100::MouseProtocolEncoding) -> u16 {
    match encoding {
        vt100::MouseProtocolEncoding::Default => 0,
        vt100::MouseProtocolEncoding::Utf8 => 1005,
        vt100::MouseProtocolEncoding::Sgr => 1006,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActiveScreen {
    Normal,
    Alternate,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct CursorState {
    pub row: u16,
    pub column: u16,
    pub visible: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct TerminalModes {
    pub application_cursor: bool,
    pub application_keypad: bool,
    pub insert_mode: bool,
    pub origin_mode: bool,
    pub wraparound: bool,
    pub bracketed_paste: bool,
    pub mouse_tracking: u16,
    pub mouse_encoding: u16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct HistoryMetadata {
    pub generation: u64,
    pub revision: u64,
    pub columns: u16,
    pub screen_start: u64,
    pub end_row: u64,
    pub screen_rows: u16,
    pub oldest_row: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct HistoryRequest {
    pub generation: u64,
    pub before: u64,
    pub limit: usize,
}

/// OSC 52 event captured by the VT parser: a copy with a base64 `data`
/// payload, or a clipboard read query (`OSC 52 ; <selector> ; ?`) with
/// `data: None`. The frontend answers queries by writing the (base64)
/// clipboard contents back to the PTY as terminal input.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClipboardRequest {
    pub selector: String,
    pub data: Option<String>,
}

/// Dynamic color query captured by the VT parser: `OSC 10 ; ?` (foreground),
/// `OSC 11 ; ?` (background), or `OSC 4 ; index ; ?` (palette). Applications
/// such as pi theme themselves from the terminal's reported colors; the
/// frontend answers these queries with its own theme colors by writing the
/// OSC reply back to the PTY.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ColorQuery {
    Foreground,
    Background,
    Palette { index: u8 },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HistoryPage {
    pub generation: u64,
    pub start: u64,
    pub end: u64,
    pub oldest_row: u64,
    pub rows: Vec<HistoryRow>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HistoryError {
    pub generation: u64,
    pub oldest_row: u64,
    pub screen_start: u64,
    pub message: String,
}

/// Upper bound on matches returned by a single terminal-history search so
/// the wire payload stays bounded (design D4); `total` still reports every
/// match found.
pub const SEARCH_MATCH_LIMIT: usize = 10_000;

/// Find-in-history request from the client. `id` is client-chosen and echoed
/// back so stale replies can be correlated and dropped.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchRequest {
    pub id: u64,
    pub generation: u64,
    pub query: String,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub whole_word: bool,
    #[serde(default)]
    pub regex: bool,
}

/// One match: `(row, col, len)` with row in absolute display-row coordinates
/// (same space as history pages) and col/len in visible cell columns.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(from = "(u64, u16, u16)", into = "(u64, u16, u16)")]
pub struct SearchMatch {
    pub row: u64,
    pub col: u16,
    pub len: u16,
}

impl From<(u64, u16, u16)> for SearchMatch {
    fn from((row, col, len): (u64, u16, u16)) -> Self {
        Self { row, col, len }
    }
}

impl From<SearchMatch> for (u64, u16, u16) {
    fn from(m: SearchMatch) -> Self {
        (m.row, m.col, m.len)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchResults {
    pub id: u64,
    pub generation: u64,
    pub total: u64,
    pub truncated: bool,
    pub matches: Vec<SearchMatch>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SearchErrorKind {
    InvalidRegex,
    StaleGeneration,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchError {
    pub id: u64,
    pub generation: u64,
    pub kind: SearchErrorKind,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HistoryCell {
    pub text: String,
    pub width: u8,
    pub wide_continuation: bool,
    pub fg: TerminalColor,
    pub bg: TerminalColor,
    pub bold: bool,
    pub dim: bool,
    pub italic: bool,
    pub underline: bool,
    pub inverse: bool,
    pub stale: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HistoryRow {
    pub wrapped: bool,
    pub cells: Vec<HistoryCell>,
}

#[derive(Clone, PartialEq, Eq)]
pub struct CanonicalScreen {
    pub active_screen: ActiveScreen,
    pub screen_rows: u16,
    pub columns: u16,
    pub screen: Vec<HistoryRow>,
    pub cursor: CursorState,
    pub modes: TerminalModes,
    pub title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScreenFrame {
    Diff(ScreenDiff),
    Snapshot(ScreenSnapshot),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScreenCellRun {
    pub row: u16,
    pub column: u16,
    pub wrapped: bool,
    pub cells: Vec<HistoryCell>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScreenDiff {
    pub generation: u64,
    pub base_revision: u64,
    pub revision: u64,
    pub active_screen: ActiveScreen,
    pub screen_rows: u16,
    pub columns: u16,
    pub cell_runs: Vec<ScreenCellRun>,
    pub cursor: CursorState,
    pub modes: TerminalModes,
    pub title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScreenSnapshot {
    pub generation: u64,
    pub revision: u64,
    pub active_screen: ActiveScreen,
    pub screen_rows: u16,
    pub columns: u16,
    pub screen: Vec<HistoryRow>,
    pub cursor: CursorState,
    pub modes: TerminalModes,
    pub title: Option<String>,
}

pub fn encode_active_screen(bytes: &mut Vec<u8>, screen: ActiveScreen) {
    bytes.push(match screen {
        ActiveScreen::Normal => 0,
        ActiveScreen::Alternate => 1,
    })
}

pub fn decode_active_screen(data: &[u8], offset: &mut usize) -> Result<ActiveScreen, String> {
    if *offset >= data.len() {
        return Err("active screen is truncated".to_string());
    }
    let tag = data[*offset];
    *offset += 1;
    match tag {
        0 => Ok(ActiveScreen::Normal),
        1 => Ok(ActiveScreen::Alternate),
        _ => Err(format!("invalid active screen tag: {tag}")),
    }
}

pub fn encode_cells(bytes: &mut Vec<u8>, cells: &[HistoryCell]) {
    let mut runs: Vec<(u64, &HistoryCell)> = Vec::new();
    let mut index = 0;
    while index < cells.len() {
        let mut end = index + 1;
        while end < cells.len() && cells[end] == cells[index] {
            end += 1;
        }
        runs.push(((end - index) as u64, &cells[index]));
        index = end;
    }

    encode_varint(runs.len() as u64, bytes);
    for (repeat, cell) in runs {
        encode_varint(repeat, bytes);
        encode_cell(bytes, cell);
    }
}

pub fn encode_cell(bytes: &mut Vec<u8>, cell: &HistoryCell) {
    encode_varint(cell.text.len() as u64, bytes);
    bytes.extend_from_slice(cell.text.as_bytes());
    bytes.push(cell.width);

    let mut cell_flags = 0u8;
    if cell.wide_continuation {
        cell_flags |= 1 << 0;
    }
    if cell.bold {
        cell_flags |= 1 << 1;
    }
    if cell.dim {
        cell_flags |= 1 << 2;
    }
    if cell.italic {
        cell_flags |= 1 << 3;
    }
    if cell.underline {
        cell_flags |= 1 << 4;
    }
    if cell.inverse {
        cell_flags |= 1 << 5;
    }
    if cell.stale {
        cell_flags |= 1 << 6;
    }

    bytes.push(cell_flags);

    encode_color(bytes, &cell.fg);
    encode_color(bytes, &cell.bg);
}

pub fn decode_cell(data: &[u8], offset: &mut usize) -> Result<HistoryCell, String> {
    let text_len = decode_varint(data, offset)? as usize;
    if *offset + text_len > data.len() {
        return Err("cell text is truncated.".to_string());
    }
    let text = String::from_utf8(data[*offset..*offset + text_len].to_vec())
        .map_err(|err| format!("invalid cell text: {err}"))?;
    *offset += text_len;
    if *offset >= data.len() {
        return Err("cell metadata is truncated.".to_string());
    }
    let width = data[*offset];
    *offset += 1;
    if *offset >= data.len() {
        return Err("cell flags are truncated.".to_string());
    }
    let cell_flags = data[*offset];
    *offset += 1;
    let fg = decode_color(data, offset)?;
    let bg = decode_color(data, offset)?;

    Ok(HistoryCell {
        text,
        width,
        wide_continuation: (cell_flags & (1 << 0)) != 0,
        fg,
        bg,
        bold: (cell_flags & (1 << 1)) != 0,
        dim: (cell_flags & (1 << 2)) != 0,
        italic: (cell_flags & (1 << 3)) != 0,
        underline: (cell_flags & (1 << 4)) != 0,
        inverse: (cell_flags & (1 << 5)) != 0,
        stale: (cell_flags & (1 << 6)) != 0,
    })
}

pub fn encode_cursor(bytes: &mut Vec<u8>, cursor: &CursorState) {
    encode_u16(cursor.row, bytes);
    encode_u16(cursor.column, bytes);
    bytes.push(u8::from(cursor.visible));
}

pub fn decode_cursor(data: &[u8], offset: &mut usize) -> Result<CursorState, String> {
    let row = decode_u16(data, offset)?;
    let column = decode_u16(data, offset)?;
    if *offset >= data.len() {
        return Err("cursor visibility is truncated.".to_string());
    }
    let visible = data[*offset] != 0;
    *offset += 1;
    Ok(CursorState {
        row,
        column,
        visible,
    })
}

pub fn encode_modes(bytes: &mut Vec<u8>, modes: &TerminalModes) {
    let mut flags = 0u8;
    if modes.application_cursor {
        flags |= 1 << 0;
    }
    if modes.application_keypad {
        flags |= 1 << 1;
    }
    if modes.insert_mode {
        flags |= 1 << 2;
    }
    if modes.origin_mode {
        flags |= 1 << 3;
    }
    if modes.wraparound {
        flags |= 1 << 4;
    }
    if modes.bracketed_paste {
        flags |= 1 << 5;
    }

    bytes.push(flags);
    encode_u16(modes.mouse_tracking, bytes);
    encode_u16(modes.mouse_encoding, bytes);
}

pub fn decode_modes(data: &[u8], offset: &mut usize) -> Result<TerminalModes, String> {
    if *offset >= data.len() {
        return Err("terminal modes are truncated.".to_string());
    }
    let flags = data[*offset];
    *offset += 1;
    let mouse_tracking = decode_u16(data, offset)?;
    let mouse_encoding = decode_u16(data, offset)?;

    Ok(TerminalModes {
        application_cursor: (flags & (1 << 0)) != 0,
        application_keypad: (flags & (1 << 1)) != 0,
        insert_mode: (flags & (1 << 2)) != 0,
        origin_mode: (flags & (1 << 3)) != 0,
        wraparound: (flags & (1 << 4)) != 0,
        bracketed_paste: (flags & (1 << 5)) != 0,
        mouse_tracking,
        mouse_encoding,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modes_round_trip_extends_mouse_encoding() {
        let modes = TerminalModes {
            application_cursor: true,
            application_keypad: false,
            insert_mode: true,
            origin_mode: false,
            wraparound: true,
            bracketed_paste: true,
            mouse_tracking: 1002,
            mouse_encoding: 1006,
        };

        let mut bytes = Vec::new();
        encode_modes(&mut bytes, &modes);
        let mut offset = 0;
        let decoded = decode_modes(&bytes, &mut offset).unwrap();

        assert_eq!(decoded, modes);
        assert_eq!(offset, bytes.len());
    }
}

pub fn encode_title(bytes: &mut Vec<u8>, title: &Option<String>) {
    match title {
        None => bytes.push(0),
        Some(text) => {
            bytes.push(1);
            encode_varint(text.len() as u64, bytes);
            bytes.extend_from_slice(text.as_bytes());
        }
    }
}

pub fn decode_title(data: &[u8], offset: &mut usize) -> Result<Option<String>, String> {
    if *offset >= data.len() {
        return Err("title is truncated.".to_string());
    }
    let tag = data[*offset];
    *offset += 1;
    match tag {
        0 => Ok(None),
        1 => {
            let len = decode_varint(data, offset)? as usize;
            if *offset + len > data.len() {
                return Err("title text is truncated.".to_string());
            }
            let text = String::from_utf8(data[*offset..*offset + len].to_vec())
                .map_err(|err| format!("invalid title text: {err}"))?;
            *offset += len;
            Ok(Some(text))
        }
        _ => Err(format!("invalid title tag: {tag}")),
    }
}

pub fn encode_row(bytes: &mut Vec<u8>, row: &HistoryRow) {
    let mut row_flags = 0u8;
    if row.wrapped {
        row_flags |= 1 << 0;
    }
    bytes.push(row_flags);
    encode_cells(bytes, &row.cells);
}

pub fn decode_row(data: &[u8], offset: &mut usize) -> Result<HistoryRow, String> {
    if *offset >= data.len() {
        return Err("row header is truncated.".to_string());
    }
    let row_flags = data[*offset];
    *offset += 1;
    let cells = decode_cells(data, offset)?;

    Ok(HistoryRow {
        wrapped: (row_flags & (1 << 0)) != 0,
        cells,
    })
}

pub fn decode_header(
    data: &[u8],
    magic: &[u8; 3],
    version: u8,
    kind: &str,
) -> Result<usize, String> {
    if data.len() < 4 {
        return Err(format!("{kind} is too short"));
    }
    if &data[..3] != magic {
        return Err(format!("{kind} magic mismatch"));
    }
    if data[3] != version {
        return Err(format!("unsupported {kind} version: {}", data[3]));
    }
    Ok(4)
}

pub fn decode_cells(data: &[u8], offset: &mut usize) -> Result<Vec<HistoryCell>, String> {
    let run_count = decode_varint(data, offset)? as usize;
    let mut cells = Vec::new();
    for _ in 0..run_count {
        let repeat = decode_varint(data, offset)? as usize;
        if repeat == 0 {
            return Err("cell run has zero repeats.".to_string());
        }
        let cell = decode_cell(data, offset)?;
        for _ in 0..repeat {
            cells.push(cell.clone());
        }
    }

    Ok(cells)
}
