pub use crate::term::TerminalColor;
use crate::{
    encode::{decode_varint, encode_varint},
    term::{
        color, decode_header, decode_row, encode_row, HistoryCell, HistoryPage, HistoryRequest,
        HISTORY_PAGE_MAGIC, HISTORY_PAGE_VERSION,
    },
};

impl HistoryPage {
    pub fn to_binary(&self) -> Vec<u8> {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(HISTORY_PAGE_MAGIC);
        bytes.push(HISTORY_PAGE_VERSION);

        encode_varint(self.generation, &mut bytes);
        encode_varint(self.start, &mut bytes);
        encode_varint(self.end, &mut bytes);
        encode_varint(self.oldest_row, &mut bytes);
        encode_varint(self.rows.len() as u64, &mut bytes);

        for row in &self.rows {
            encode_row(&mut bytes, row);
        }

        bytes
    }

    pub fn from_binary(data: &[u8]) -> Result<Self, String> {
        let mut offset = decode_header(
            data,
            HISTORY_PAGE_MAGIC,
            HISTORY_PAGE_VERSION,
            "history page",
        )?;
        let generation = decode_varint(data, &mut offset)?;
        let start = decode_varint(data, &mut offset)?;
        let end = decode_varint(data, &mut offset)?;
        let oldest_row = decode_varint(data, &mut offset)?;
        let row_count = decode_varint(data, &mut offset)? as usize;

        let mut rows = Vec::with_capacity(row_count);
        for _ in 0..row_count {
            rows.push(decode_row(data, &mut offset)?);
        }

        Ok(Self {
            generation,
            start,
            end,
            oldest_row,
            rows,
        })
    }
}

impl HistoryRequest {
    pub fn normalized(self, max_limit: usize) -> Self {
        Self {
            limit: self.limit.clamp(1, max_limit),
            ..self
        }
    }
}

pub fn history_cell(screen: &vt100::Screen, row: u16, col: u16) -> HistoryCell {
    let cell = screen.cell(row, col);
    // vt100 clears the continuation cell of a wide character with default
    // attributes, so `bgcolor()` on it reports the default color instead of
    // the wide character's. Mirror the lead cell's attributes so the
    // background spans both columns when rendered.
    let attrs = match cell {
        Some(cell) if cell.is_wide_continuation() && col > 0 => screen.cell(row, col - 1),
        _ => cell,
    };
    match (cell, attrs) {
        (Some(cell), Some(attrs)) => HistoryCell {
            text: cell.contents().to_string(),
            width: if cell.is_wide() {
                2
            } else if cell.is_wide_continuation() {
                0
            } else {
                1
            },
            wide_continuation: cell.is_wide_continuation(),
            fg: color(attrs.fgcolor()),
            bg: color(attrs.bgcolor()),
            bold: attrs.bold(),
            dim: attrs.dim(),
            italic: attrs.italic(),
            underline: attrs.underline(),
            inverse: attrs.inverse(),
            stale: cell.is_stale(),
        },
        _ => HistoryCell {
            text: String::new(),
            width: 0,
            wide_continuation: false,
            fg: TerminalColor::Named(0),
            bg: TerminalColor::Named(0),
            bold: false,
            dim: false,
            italic: false,
            underline: false,
            inverse: false,
            stale: false,
        },
    }
}

#[cfg(test)]
mod tests {
    use crate::term::HistoryRow;
    use crate::term::{
        ActiveScreen, CursorState, ScreenCellRun, ScreenDiff, ScreenSnapshot, TerminalColor,
        TerminalModes,
    };

    use super::*;

    #[test]
    fn protocol_round_trip_preserves_ranges_and_generation() {
        let page = HistoryPage {
            generation: 9,
            start: 12,
            end: 13,
            oldest_row: 3,
            rows: vec![HistoryRow {
                wrapped: true,
                cells: vec![HistoryCell {
                    text: "x".into(),
                    width: 1,
                    wide_continuation: false,
                    fg: TerminalColor::Rgb(1, 2, 3),
                    bg: TerminalColor::Indexed(4),
                    bold: true,
                    dim: false,
                    italic: true,
                    underline: false,
                    inverse: false,
                    stale: false,
                }],
            }],
        };

        let encoded = serde_json::to_vec(&page).unwrap();
        let decoded: HistoryPage = serde_json::from_slice(&encoded).unwrap();
        assert_eq!(decoded, page);
    }

    #[test]
    fn binary_frames_reject_unsupported_versions() {
        let page = HistoryPage {
            generation: 1,
            start: 0,
            end: 0,
            oldest_row: 0,
            rows: vec![],
        };
        let mut encoded = page.to_binary();
        encoded[3] = HISTORY_PAGE_VERSION - 1;
        let err = HistoryPage::from_binary(&encoded).unwrap_err();
        assert!(err.contains("version"), "{err}");
    }

    #[test]
    fn request_limit_is_bounded() {
        let request = HistoryRequest {
            generation: 1,
            before: 10,
            limit: usize::MAX,
        }
        .normalized(64);
        assert_eq!(request.limit, 64);
    }

    #[test]
    fn history_page_binary_round_trip_preserves_cell_data() {
        let page = HistoryPage {
            generation: 42,
            start: 7,
            end: 9,
            oldest_row: 3,
            rows: vec![HistoryRow {
                wrapped: true,
                cells: vec![
                    HistoryCell {
                        text: "A".into(),
                        width: 1,
                        wide_continuation: false,
                        fg: TerminalColor::Rgb(1, 2, 3),
                        bg: TerminalColor::Indexed(4),
                        bold: true,
                        dim: false,
                        italic: true,
                        underline: true,
                        inverse: false,
                        stale: false,
                    },
                    HistoryCell {
                        text: "中".into(),
                        width: 2,
                        wide_continuation: false,
                        fg: TerminalColor::Named(7),
                        bg: TerminalColor::Named(0),
                        bold: false,
                        dim: true,
                        italic: false,
                        underline: false,
                        inverse: true,
                        stale: true,
                    },
                ],
            }],
        };

        let encoded = page.to_binary();
        let decoded = HistoryPage::from_binary(&encoded).unwrap();
        assert_eq!(decoded, page);
    }

    #[test]
    fn screen_frames_round_trip_changed_cells_and_state() {
        let styled_cell = HistoryCell {
            text: "a\u{301}".into(),
            width: 1,
            wide_continuation: false,
            fg: TerminalColor::Rgb(1, 2, 3),
            bg: TerminalColor::Indexed(4),
            bold: true,
            dim: false,
            italic: true,
            underline: true,
            inverse: false,
            stale: true,
        };
        let blank_cell = HistoryCell {
            text: String::new(),
            width: 1,
            wide_continuation: false,
            fg: TerminalColor::Named(0),
            bg: TerminalColor::Named(0),
            bold: false,
            dim: false,
            italic: false,
            underline: false,
            inverse: false,
            stale: false,
        };
        let cursor = CursorState {
            row: 2,
            column: 3,
            visible: true,
        };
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
        let diff = ScreenDiff {
            generation: 9,
            base_revision: 41,
            revision: 42,
            active_screen: ActiveScreen::Alternate,
            screen_rows: 24,
            columns: 80,
            cell_runs: vec![ScreenCellRun {
                row: 2,
                column: 3,
                wrapped: true,
                cells: vec![styled_cell.clone(), blank_cell.clone()],
            }],
            cursor,
            modes,
            title: Some("Agent settings".into()),
        };

        let snapshot = ScreenSnapshot {
            generation: 9,
            revision: 42,
            active_screen: ActiveScreen::Alternate,
            screen_rows: 24,
            columns: 80,
            screen: vec![HistoryRow {
                wrapped: false,
                cells: vec![styled_cell, blank_cell],
            }],
            cursor,
            modes,
            title: Some("Agent settings".into()),
        };

        assert_eq!(ScreenDiff::from_binary(&diff.to_binary()).unwrap(), diff);
        assert_eq!(
            ScreenSnapshot::from_binary(&snapshot.to_binary()).unwrap(),
            snapshot
        );
    }
}
