use crate::{
    encode::{decode_u16, decode_varint, encode_u16, encode_varint},
    term::{
        cons::{SCREEN_DIFF_MAGIC, SCREEN_DIFF_VERSION},
        decode_active_screen, decode_cells, decode_cursor, decode_header, decode_modes,
        decode_title, encode_active_screen, encode_cells, encode_cursor, encode_modes,
        encode_title, CanonicalScreen, ScreenCellRun, ScreenDiff,
    },
};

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
            cell_runs.push(ScreenCellRun {
                row: row_index as u16,
                column: 0,
                wrapped: current_row.wrapped,
                cells: current_row.cells.clone(),
            });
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
            cell_runs.push(ScreenCellRun {
                row: row_index as u16,
                column: start as u16,
                wrapped: current_row.wrapped,
                cells: current_row.cells[start..colum].to_vec(),
            })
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
