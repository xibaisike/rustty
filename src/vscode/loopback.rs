//! The launcher's own loopback HTTP surface: a minimal HTTP/1.1 client for the
//! routes the launcher answers itself. It speaks only to the address the
//! supervisor reports, follows no redirects, and bounds what it will read.

use std::time::Duration;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    time::timeout,
};

/// What the launcher answered: its status, the two headers a client needs and
/// the body, already de-chunked.
pub(crate) struct Reply {
    pub status: u16,
    pub content_type: Option<String>,
    pub cache_control: Option<String>,
    pub body: Vec<u8>,
}

/// One request to the launcher. `target` is a path with its query, and both it
/// and the method are refused unless they are plain — a target built from
/// client input must never be able to add a line of its own to the request.
pub(crate) async fn request(
    base_url: &str,
    method: &str,
    target: &str,
    body: Option<&[u8]>,
    limit: u64,
    within: Duration,
) -> Result<Reply, String> {
    if !target.starts_with('/')
        || target.chars().any(|c| c.is_control() || c.is_whitespace())
        || method.chars().any(|c| c.is_control() || c.is_whitespace())
        || method.is_empty()
    {
        return Err(format!("unsupported request: {method} {target}"));
    }
    let (host, port) = address(base_url)?;
    let mut head = format!(
        "{method} {target} HTTP/1.1\r\nHost: {host}:{port}\r\nAccept: application/json\r\nConnection: close\r\n"
    );
    if let Some(body) = body {
        head.push_str(&format!(
            "Content-Type: application/json\r\nContent-Length: {}\r\n",
            body.len()
        ));
    }
    head.push_str("\r\n");
    timeout(within, async {
        let mut socket = TcpStream::connect((host.as_str(), port))
            .await
            .map_err(|error| format!("cannot reach the VS Code server: {error}"))?;
        socket
            .write_all(head.as_bytes())
            .await
            .map_err(|error| format!("cannot send the request to the VS Code server: {error}"))?;
        if let Some(body) = body {
            socket.write_all(body).await.map_err(|error| {
                format!("cannot send the request to the VS Code server: {error}")
            })?;
        }
        let mut raw = Vec::new();
        socket
            .take(limit)
            .read_to_end(&mut raw)
            .await
            .map_err(|error| format!("cannot read the VS Code server's answer: {error}"))?;
        response(&raw)
    })
    .await
    .map_err(|_| "the VS Code server did not answer in time".to_string())?
}

fn address(base_url: &str) -> Result<(String, u16), String> {
    let unsupported = || format!("unsupported VS Code server address: {base_url}");
    let authority = base_url.strip_prefix("http://").ok_or_else(unsupported)?;
    let (host, port) = authority.rsplit_once(':').ok_or_else(unsupported)?;
    let port = port.parse::<u16>().map_err(|_| unsupported())?;
    Ok((host.to_string(), port))
}

fn response(raw: &[u8]) -> Result<Reply, String> {
    let split = raw
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or("the VS Code server answered no headers")?;
    let head = String::from_utf8_lossy(&raw[..split]).to_string();
    let mut lines = head.split("\r\n");
    let status = lines.next().unwrap_or_default();
    let code = status
        .split_ascii_whitespace()
        .nth(1)
        .and_then(|code| code.parse::<u16>().ok())
        .ok_or_else(|| format!("the VS Code server answered an unreadable status: {status}"))?;
    let mut content_type = None;
    let mut cache_control = None;
    let mut chunked = false;
    for line in lines {
        let (name, value) = line.split_once(':').unwrap_or((line, ""));
        let value = value.trim().to_string();
        if name.trim().eq_ignore_ascii_case("content-type") {
            content_type = Some(value);
        } else if name.trim().eq_ignore_ascii_case("cache-control") {
            cache_control = Some(value);
        } else if name.trim().eq_ignore_ascii_case("transfer-encoding")
            && value.to_ascii_lowercase().contains("chunked")
        {
            chunked = true;
        }
    }
    let body = &raw[split + 4..];
    Ok(Reply {
        status: code,
        content_type,
        cache_control,
        body: if chunked {
            decode(body)?
        } else {
            body.to_vec()
        },
    })
}

fn decode(mut rest: &[u8]) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    loop {
        let end = rest
            .windows(2)
            .position(|window| window == b"\r\n")
            .ok_or("the VS Code server sent a truncated chunked answer")?;
        let size = std::str::from_utf8(&rest[..end])
            .ok()
            .and_then(|line| {
                usize::from_str_radix(line.split(';').next().unwrap_or_default().trim(), 16).ok()
            })
            .ok_or("the VS Code server sent an unreadable chunk size")?;
        rest = &rest[end + 2..];
        if size == 0 {
            return Ok(body);
        }
        if rest.len() < size + 2 {
            return Err("the VS Code server sent a truncated chunk".into());
        }
        body.extend_from_slice(&rest[..size]);
        rest = &rest[size + 2..];
    }
}
