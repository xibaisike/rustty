use crate::term::TerminalColor;

pub fn encode_varint(mut value: u64, bytes: &mut Vec<u8>) {
    loop {
        let mut byte = (value & 0x7F) as u8;
        value >>= 7;
        if value != 0 {
            byte |= 0x80;
        }
        bytes.push(byte);
        if value == 0 {
            break;
        }
    }
}

pub fn decode_varint(data: &[u8], offset: &mut usize) -> Result<u64, String> {
    let mut value = 0u64;
    let mut shift = 0u32;

    loop {
        if *offset >= data.len() {
            return Err("varint is truncated.".to_string());
        }
        let byte = data[*offset];
        *offset += 1;
        value |= u64::from(byte & 0x7F) << shift;
        if byte < 0x80 {
            return Ok(value);
        }
        shift += 7;
        if shift > 63 {
            return Err("varint is too large".to_string());
        }
    }
}

pub fn encode_color(bytes: &mut Vec<u8>, color: &TerminalColor) {
    match color {
        TerminalColor::Named(value) => {
            bytes.push(0);
            bytes.push(*value);
        }
        TerminalColor::Indexed(value) => {
            bytes.push(1);
            bytes.push(*value);
        }
        TerminalColor::Rgb(r, g, b) => {
            bytes.push(2);
            bytes.push(*r);
            bytes.push(*g);
            bytes.push(*b);
        }
    }
}

pub fn decode_color(data: &[u8], offset: &mut usize) -> Result<TerminalColor, String> {
    if *offset >= data.len() {
        return Err("color is truncated".to_string());
    }
    let tag = data[*offset];
    *offset += 1;
    match tag {
        0 => {
            if *offset >= data.len() {
                return Err("named color is truncated".to_string());
            }
            let value = data[*offset];
            *offset += 1;
            Ok(TerminalColor::Named(value))
        }
        1 => {
            if *offset >= data.len() {
                return Err("indexed color is truncated".to_string());
            }
            let value = data[*offset];
            *offset += 1;
            Ok(TerminalColor::Indexed(value))
        }
        2 => {
            if *offset + 2 >= data.len() {
                return Err("rgb color is truncated".to_string());
            }
            let r = data[*offset];
            let g = data[*offset + 1];
            let b = data[*offset + 2];
            *offset += 3;
            Ok(TerminalColor::Rgb(r, g, b))
        }
        _ => Err(format!("invalid color tag: {tag}")),
    }
}

pub fn encode_u16(value: u16, bytes: &mut Vec<u8>) {
    encode_varint(u64::from(value), bytes);
}

pub fn decode_u16(data: &[u8], offset: &mut usize) -> Result<u16, String> {
    let value = decode_varint(data, offset)?;
    u16::try_from(value).map_err(|_| format!("u16 value is out of range: {value}"))
}
