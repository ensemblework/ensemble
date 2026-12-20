//! One JSON request to this computer's runtime over loopback, with the port and launch token `api.json` names
//! (read again every time: the runtime may have restarted on another port).

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::Path;
use std::time::Duration;

use serde::Deserialize;

#[derive(Deserialize)]
struct Discovery {
    port: u16,
    token: String,
    #[serde(default)]
    pid: Option<u32>,
}

/// The process `api.json` names as this computer's runtime now.
pub fn runtime_pid(discovery: &Path) -> Option<u32> {
    let text = std::fs::read_to_string(discovery).ok()?;
    serde_json::from_str::<Discovery>(&text).ok()?.pid
}

pub fn call(discovery: &Path, method: &str, path: &str, body: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
    let text = std::fs::read_to_string(discovery).map_err(|error| error.to_string())?;
    let found: Discovery = serde_json::from_str(&text).map_err(|error| error.to_string())?;
    let address = SocketAddr::from(([127, 0, 0, 1], found.port));
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(3)).map_err(|error| error.to_string())?;
    stream.set_read_timeout(Some(Duration::from_secs(10))).map_err(|error| error.to_string())?;
    stream.set_write_timeout(Some(Duration::from_secs(5))).map_err(|error| error.to_string())?;
    let payload = body.map(|value| value.to_string()).unwrap_or_default();
    let mut request = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\nX-Ensemble-Tray: cli\r\nAccept: application/json\r\nConnection: close\r\n",
        found.port, found.token
    );
    if method != "GET" {
        request.push_str(&format!("Content-Type: application/json\r\nContent-Length: {}\r\n", payload.len()));
    }
    request.push_str("\r\n");
    request.push_str(&payload);
    stream.write_all(request.as_bytes()).map_err(|error| error.to_string())?;
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).map_err(|error| error.to_string())?;
    let (status, value) = parse_response(&raw)?;
    if (200..300).contains(&status) {
        Ok(value)
    } else {
        Err(value.get("error").and_then(|error| error.as_str()).unwrap_or("refused").to_string())
    }
}

/// The status code and JSON body of an HTTP/1.1 response, plain or chunked.
pub fn parse_response(raw: &[u8]) -> Result<(u16, serde_json::Value), String> {
    let split = raw.windows(4).position(|window| window == b"\r\n\r\n").ok_or("no response")?;
    let head = String::from_utf8_lossy(&raw[..split]).to_string();
    let mut body = raw[split + 4..].to_vec();
    let status = head.split_whitespace().nth(1).and_then(|code| code.parse::<u16>().ok()).ok_or("no status")?;
    if head.lines().any(|line| line.to_ascii_lowercase().starts_with("transfer-encoding:") && line.to_ascii_lowercase().contains("chunked")) {
        body = unchunk(&body)?;
    }
    let value = if body.is_empty() { serde_json::Value::Null } else { serde_json::from_slice(&body).map_err(|error| error.to_string())? };
    Ok((status, value))
}

fn unchunk(mut body: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    loop {
        let line_end = body.windows(2).position(|window| window == b"\r\n").ok_or("bad chunk")?;
        let size_text = String::from_utf8_lossy(&body[..line_end]).to_string();
        let size = usize::from_str_radix(size_text.split(';').next().unwrap_or("").trim(), 16).map_err(|_| "bad chunk size")?;
        body = &body[line_end + 2..];
        if size == 0 {
            return Ok(out);
        }
        if body.len() < size + 2 {
            return Err("short chunk".into());
        }
        out.extend_from_slice(&body[..size]);
        body = &body[size + 2..];
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_plain_and_chunked_replies() {
        let plain = b"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 17\r\n\r\n{\"state\":\"idle\"}";
        assert_eq!(parse_response(plain).unwrap(), (200, serde_json::json!({ "state": "idle" })));
        let chunked = b"HTTP/1.1 409 Conflict\r\nTransfer-Encoding: chunked\r\n\r\n6\r\n{\"erro\r\na\r\nr\":\"nope\"}\r\n0\r\n\r\n";
        assert_eq!(parse_response(chunked).unwrap(), (409, serde_json::json!({ "error": "nope" })));
        assert!(parse_response(b"garbage").is_err());
    }
}
