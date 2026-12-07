use crate::{
    encode::{decode_u16, decode_varint, encode_u16, encode_varint},
    term::{
        cons::{SCREEN_DIFF_MAGIC, SCREEN_DIFF_VERSION},
        decode_active_screen, decode_cells, decode_cursor, decode_header, decode_modes,
        decode_title, encode_active_screen, encode_cells, encode_cursor, encode_modes,
        encode_title, CanonicalScreen, HistoryCell, ScreenCellRun, ScreenDiff,
    },
};

/// Push `cells` as runs that never mix stale and fresh cells, so the client
/// can render each stale block as a unit.
fn push_stale_split_runs(
    cell_runs: &mut Vec<ScreenCellRun>,
    row: u16,
    start: u16,
    wrapped: bool,
    cells: &[HistoryCell],
) {
    let mut offset = 0;
    while offset < cells.len() {
        let stale = cells[offset].stale;
        let mut end = offset + 1;
        while end < cells.len() && cells[end].stale == stale {
            end += 1;
        }
        cell_runs.push(ScreenCellRun {
            row,
            column: start + offset as u16,
            wrapped,
            cells: cells[offset..end].to_vec(),
        });
        offset = end;
    }
}

pub fn screen_diff(
    generation: u64,
    base_revision: u64,
    revision: u64,
    previous: &CanonicalScreen,
    current: &CanonicalScreen,
) -> ScreenDiff {
    let mut cell_runs = Vec::new();
    for (row_index, (previous_row, current_row)) in
        previous.screen.iter().zip(&current.screen).enumerate()
    {
        if previous_row.wrapped != current_row.wrapped {
            push_stale_split_runs(
                &mut cell_runs,
                row_index as u16,
                0,
                current_row.wrapped,
                &current_row.cells,
            );
            continue;
        }

        let mut colum = 0;
        while colum < current_row.cells.len() {
            if previous_row.cells.get(colum) == current_row.cells.get(colum) {
                colum += 1;
                continue;
            }
            let start = colum;
            while colum < current_row.cells.len()
                && previous_row.cells.get(colum) != current_row.cells.get(colum)
            {
                colum += 1;
            }
            push_stale_split_runs(
                &mut cell_runs,
                row_index as u16,
                start as u16,
                current_row.wrapped,
                &current_row.cells[start..colum],
            );
        }
    }

    ScreenDiff {
        generation,
        base_revision,
        revision,
        active_screen: current.active_screen,
        screen_rows: current.screen_rows,
        columns: current.columns,
        cell_runs,
        cursor: current.cursor,
        modes: current.modes,
        title: current.title.clone(),
    }
}

impl ScreenDiff {
    pub fn to_binary(&self) -> Vec<u8> {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(SCREEN_DIFF_MAGIC);
        bytes.push(SCREEN_DIFF_VERSION);

        encode_varint(self.generation, &mut bytes);
        encode_varint(self.base_revision, &mut bytes);
        encode_varint(self.revision, &mut bytes);
        encode_active_screen(&mut bytes, self.active_screen);
        encode_u16(self.screen_rows, &mut bytes);
        encode_u16(self.columns, &mut bytes);
        encode_varint(self.cell_runs.len() as u64, &mut bytes);

        for run in &self.cell_runs {
            encode_u16(run.row, &mut bytes);
            encode_u16(run.column, &mut bytes);
            bytes.push(u8::from(run.wrapped));
            encode_cells(&mut bytes, &run.cells);
        }

        encode_cursor(&mut bytes, &self.cursor);
        encode_modes(&mut bytes, &self.modes);
        encode_title(&mut bytes, &self.title);

        bytes
    }

    pub fn from_binary(data: &[u8]) -> Result<Self, String> {
        let mut offset =
            decode_header(data, SCREEN_DIFF_MAGIC, SCREEN_DIFF_VERSION, "screen diff")?;
        let generation = decode_varint(data, &mut offset)?;
        let base_revision = decode_varint(data, &mut offset)?;
        let revision = decode_varint(data, &mut offset)?;
        let active_screen = decode_active_screen(data, &mut offset)?;
        let screen_rows = decode_u16(data, &mut offset)?;
        let columns = decode_u16(data, &mut offset)?;
        let run_count = decode_varint(data, &mut offset)? as usize;

        let mut cell_runs = Vec::with_capacity(run_count);
        for _ in 0..run_count {
            let row = decode_u16(data, &mut offset)?;
            let column = decode_u16(data, &mut offset)?;
            if offset >= data.len() {
                return Err("screen diff run header is truncated.".to_string());
            }
            let wrapped = data[offset] != 0;
            offset += 1;
            let cells = decode_cells(data, &mut offset)?;
            cell_runs.push(ScreenCellRun {
                row,
                column,
                wrapped,
                cells,
            });
        }

        let cursor = decode_cursor(data, &mut offset)?;
        let modes = decode_modes(data, &mut offset)?;
        let title = decode_title(data, &mut offset)?;

        Ok(Self {
            generation,
            base_revision,
            revision,
            active_screen,
            screen_rows,
            columns,
            cell_runs,
            cursor,
            modes,
            title,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::term::{ActiveScreen, CursorState, HistoryRow, TerminalColor, TerminalModes};

    fn cell(text: &str, stale: bool) -> HistoryCell {
        HistoryCell {
            text: text.to_string(),
            width: 1,
            wide_continuation: false,
            fg: TerminalColor::Named(0),
            bg: TerminalColor::Named(0),
            bold: false,
            dim: false,
            italic: false,
            underline: false,
            inverse: false,
            stale,
        }
    }

    fn screen(cells: Vec<HistoryCell>, wrapped: bool) -> CanonicalScreen {
        CanonicalScreen {
            active_screen: ActiveScreen::Normal,
            screen_rows: 1,
            columns: cells.len() as u16,
            screen: vec![HistoryRow { wrapped, cells }],
            cursor: CursorState {
                row: 0,
                column: 0,
                visible: true,
            },
            modes: TerminalModes::default(),
            title: None,
        }
    }

    #[test]
    fn changed_span_splits_at_stale_boundary() {
        let previous = screen(
            vec![
                cell("a", false),
                cell("b", false),
                cell("c", false),
                cell("d", false),
            ],
            false,
        );
        let current = screen(
            vec![
                cell("a", false),
                cell("B", false),
                cell("c", true),
                cell("d", true),
            ],
            false,
        );
        let diff = screen_diff(1, 0, 1, &previous, &current);

        assert_eq!(diff.cell_runs.len(), 2);
        assert_eq!(diff.cell_runs[0].column, 1);
        assert!(diff.cell_runs[0].cells.iter().all(|c| !c.stale));
        assert_eq!(diff.cell_runs[1].column, 2);
        assert!(diff.cell_runs[1].cells.iter().all(|c| c.stale));
    }

    #[test]
    fn wrapped_change_reemits_row_as_stale_split_runs() {
        let previous = screen(vec![cell("a", false), cell("b", true)], false);
        let current = screen(vec![cell("a", false), cell("b", true)], true);
        let diff = screen_diff(1, 0, 1, &previous, &current);

        assert_eq!(diff.cell_runs.len(), 2);
        assert_eq!(diff.cell_runs[0].column, 0);
        assert!(!diff.cell_runs[0].cells[0].stale);
        assert_eq!(diff.cell_runs[1].column, 1);
        assert!(diff.cell_runs[1].cells[0].stale);
        assert!(diff.cell_runs.iter().all(|r| r.wrapped));
    }
}
