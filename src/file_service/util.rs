use std::io;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use sha2::{Digest, Sha256};

use crate::file_service::error::FileError;

pub fn etag(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("sha256:{}", hex::encode(hasher.finalize()))
}

pub async fn hash_file(path: &std::path::Path) -> io::Result<String> {
    let mut file = tokio::fs::File::open(path).await?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let count = tokio::io::AsyncReadExt::read(&mut file, &mut buffer).await?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
    }
    Ok(format!("sha256:{}", hex::encode(hasher.finalize())))
}

pub fn format_time(time: Option<std::time::SystemTime>) -> String {
    time.and_then(|value| value.duration_since(std::time::SystemTime::UNIX_EPOCH).ok())
        .map(|value| value.as_secs().to_string())
        .unwrap_or_default()
}

pub fn encode_cursor(value: &str) -> String {
    URL_SAFE_NO_PAD.encode(value.as_bytes())
}

pub fn decode_cursor(value: &str) -> Result<String, FileError> {
    String::from_utf8(URL_SAFE_NO_PAD.decode(value).map_err(|_| cursor_error())?)
        .map_err(|_| cursor_error())
}

pub fn decode_percent_escapes(path: &str) -> Result<String, ()> {
    let bytes = path.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            if index + 2 >= bytes.len() {
                return Err(());
            }
            let hi = hex_value(bytes[index + 1])?;
            let lo = hex_value(bytes[index + 2])?;
            decoded.push((hi << 4) | lo);
            index += 3;
        } else {
            decoded.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(decoded).map_err(|_| ())
}

pub fn hex_value(byte: u8) -> Result<u8, ()> {
    match byte {
        b'0'..=b'9' => Ok(byte - b'0'),
        b'a'..=b'f' => Ok(byte - b'a' + 10),
        b'A'..=b'F' => Ok(byte - b'A' + 10),
        _ => Err(()),
    }
}

pub fn range_error() -> FileError {
    FileError::new(
        "range_not_satisfiable",
        "The requested byte range is not satisfiable.",
        None,
    )
}

pub fn cursor_error() -> FileError {
    FileError::new("bad_request", "The continuation cursor is invalid.", None)
}
