use crate::{
    encode::{decode_u16, decode_varint, encode_u16, encode_varint},
    term::{
        cons::{SCREEN_SNAPSHOT_MAGIC, SCREEN_SNAPSHOT_VERSION},
        decode_active_screen, decode_cursor, decode_header, decode_modes, decode_row, decode_title,
        encode_active_screen, encode_cursor, encode_modes, encode_row, encode_title,
        CanonicalScreen, ScreenSnapshot,
    },
};

pub fn snapshot(generation: u64, revision: u64, screen: &CanonicalScreen) -> ScreenSnapshot {
    ScreenSnapshot {
        generation,
        revision,
        active_screen: screen.active_screen,
        screen_rows: screen.screen_rows,
        columns: screen.columns,
        screen: screen.screen.clone(),
        cursor: screen.cursor,
        modes: screen.modes,
        title: screen.title.clone(),
    }
}

pub fn compatible(previous: &CanonicalScreen, current: &CanonicalScreen) -> bool {
    previous.active_screen == current.active_screen
        && previous.screen_rows == current.screen_rows
        && previous.columns == current.columns
        && previous.screen.len() == current.screen.len()
}

impl ScreenSnapshot {
    pub fn to_binary(&self) -> Vec<u8> {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(SCREEN_SNAPSHOT_MAGIC);
        bytes.push(SCREEN_SNAPSHOT_VERSION);

        encode_varint(self.generation, &mut bytes);
        encode_varint(self.revision, &mut bytes);
        encode_active_screen(&mut bytes, self.active_screen);
        encode_u16(self.screen_rows, &mut bytes);
        encode_u16(self.columns, &mut bytes);
        encode_varint(self.screen.len() as u64, &mut bytes);

        for row in &self.screen {
            encode_row(&mut bytes, row);
        }

        encode_cursor(&mut bytes, &self.cursor);
        encode_modes(&mut bytes, &self.modes);
        encode_title(&mut bytes, &self.title);

        bytes
    }

    pub fn from_binary(data: &[u8]) -> Result<Self, String> {
        let mut offset = decode_header(
            data,
            SCREEN_SNAPSHOT_MAGIC,
            SCREEN_SNAPSHOT_VERSION,
            "screen snapshot",
        )?;
        let generation = decode_varint(data, &mut offset)?;
        let revision = decode_varint(data, &mut offset)?;
        let active_screen = decode_active_screen(data, &mut offset)?;
        let screen_rows = decode_u16(data, &mut offset)?;
        let columns = decode_u16(data, &mut offset)?;
        let row_count = decode_varint(data, &mut offset)? as usize;

        let mut screen = Vec::with_capacity(row_count);
        for _ in 0..row_count {
            screen.push(decode_row(data, &mut offset)?);
        }

        let cursor = decode_cursor(data, &mut offset)?;
        let modes = decode_modes(data, &mut offset)?;
        let title = decode_title(data, &mut offset)?;

        Ok(Self {
            generation,
            revision,
            active_screen,
            screen_rows,
            columns,
            screen,
            cursor,
            modes,
            title,
        })
    }
}
