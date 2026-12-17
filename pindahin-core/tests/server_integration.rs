use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::time::{Duration, SystemTime};

use pindahin_core::files::TransferStatus;
use pindahin_core::server::{start_axum_server_on, stop_axum_server};
use pindahin_core::state::SharedState;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

struct TestEnv {
    root: PathBuf,
    addr: SocketAddr,
    masuk_dir: PathBuf,
    keluar_dir: PathBuf,
    state: SharedState,
}

impl TestEnv {
    async fn new() -> Self {
        let root = std::env::temp_dir().join(format!("pindahin-rust-it-{}", uuid::Uuid::new_v4()));
        let _ = std::fs::create_dir_all(&root);
        let state = SharedState::load_or_init(root.clone()).expect("init test state");

        let masuk = root.join("Masuk");
        let keluar = root.join("Keluar");
        let _ = std::fs::create_dir_all(&masuk);
        let _ = std::fs::create_dir_all(&keluar);

        {
            let mut guard = state.0.lock().await;
            guard.config.masuk_dir = masuk.to_string_lossy().to_string();
            guard.config.keluar_dir = keluar.to_string_lossy().to_string();
        }

        let addr = start_axum_server_on(
            state.clone(),
            SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0),
        )
        .await
        .expect("start test axum server");

        Self {
            root,
            addr,
            masuk_dir: masuk,
            keluar_dir: keluar,
            state,
        }
    }

    async fn cleanup(self) {
        stop_axum_server(&self.state).await;
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

async fn send_raw_get(addr: SocketAddr, path: &str) -> (u16, String) {
    let mut stream = TcpStream::connect(addr).await.expect("connect");
    let req = format!("GET {path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n");
    stream.write_all(req.as_bytes()).await.expect("write GET");
    let mut buf = Vec::new();
    stream.read_to_end(&mut buf).await.expect("read GET");
    parse_http_response(&buf)
}

async fn send_multipart_upload(
    addr: SocketAddr,
    filename: &str,
    total_bytes: usize,
    abort_after_bytes: Option<usize>,
) -> Option<(u16, String)> {
    let boundary = "----PindahinRustBoundary98765";
    let part_head = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
    );
    let part_tail = format!("\r\n--{boundary}--\r\n");
    let content_length = part_head.len() + total_bytes + part_tail.len();

    let req_head = format!(
        "POST /upload HTTP/1.1\r\nHost: {addr}\r\nContent-Type: multipart/form-data; boundary={boundary}\r\nContent-Length: {content_length}\r\nConnection: close\r\n\r\n"
    );

    let mut stream = TcpStream::connect(addr).await.expect("connect");
    stream.write_all(req_head.as_bytes()).await.expect("write head");
    stream.write_all(part_head.as_bytes()).await.expect("write part head");

    let chunk = vec![b'A'; 1024 * 1024];
    let mut remaining = total_bytes;
    let mut sent = 0usize;

    while remaining > 0 {
        let to_send = remaining.min(chunk.len());
        stream.write_all(&chunk[..to_send]).await.expect("write chunk");
        remaining -= to_send;
        sent += to_send;

        if let Some(limit) = abort_after_bytes {
            if sent >= limit {
                stream.flush().await.ok();
                tokio::time::sleep(Duration::from_millis(50)).await;
                drop(stream);
                return None;
            }
        }
    }

    stream.write_all(part_tail.as_bytes()).await.expect("write tail");
    stream.flush().await.expect("flush");

    let mut resp_buf = Vec::new();
    stream.read_to_end(&mut resp_buf).await.expect("read response");
    Some(parse_http_response(&resp_buf))
}

fn parse_http_response(raw: &[u8]) -> (u16, String) {
    let text = String::from_utf8_lossy(raw);
    let (head, body) = text.split_once("\r\n\r\n").unwrap_or((text.as_ref(), ""));
    let status_line = head.lines().next().unwrap_or("");
    let status = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(0);
    (status, body.to_string())
}

#[tokio::test]
async fn upload_500mb_streams_without_pin_and_no_part_leftover() {
    let env = TestEnv::new().await;
    let size_500mb = 500 * 1024 * 1024;
    let res = send_multipart_upload(env.addr, "Video_500MB.mp4", size_500mb, None)
        .await
        .expect("expected HTTP response");

    assert_eq!(res.0, 200, "unexpected response body: {}", res.1);
    assert!(res.1.contains("Video_500MB.mp4"));

    let saved = env.masuk_dir.join("Video_500MB.mp4");
    let meta = std::fs::metadata(&saved).expect("500MB file exists");
    assert_eq!(meta.len(), size_500mb as u64);

    let has_part = std::fs::read_dir(&env.masuk_dir)
        .expect("readdir")
        .flatten()
        .any(|e| e.file_name().to_string_lossy().ends_with(".part"));
    assert!(!has_part, "no .part file should remain");

    env.cleanup().await;
}

#[tokio::test]
async fn download_works_without_pin_handles_empty_and_returns_newest_file() {
    let env = TestEnv::new().await;

    let (status_empty, body_empty) = send_raw_get(env.addr, "/download").await;
    assert_eq!(status_empty, 404);
    assert!(body_empty.contains("Folder Keluar kosong"));

    let older = env.keluar_dir.join("lama.txt");
    let newer = env.keluar_dir.join("terbaru.txt");
    std::fs::write(&older, b"isi lama").expect("write older");
    let past = SystemTime::now() - Duration::from_secs(120);
    let older_file = std::fs::File::options().write(true).open(&older).expect("open older");
    older_file.set_modified(past).expect("set older mtime");

    tokio::time::sleep(Duration::from_millis(20)).await;
    std::fs::write(&newer, b"isi paling baru").expect("write newer");

    let (status_ok, body_ok) = send_raw_get(env.addr, "/download").await;
    assert_eq!(status_ok, 200);
    assert_eq!(body_ok, "isi paling baru");

    env.cleanup().await;
}

#[tokio::test]
async fn duplicate_filenames_become_numbered_and_traversal_is_sanitized() {
    let env = TestEnv::new().await;

    let first = send_multipart_upload(env.addr, "foto.jpg", 1024, None)
        .await
        .expect("first upload");
    assert_eq!(first.0, 200);

    let second = send_multipart_upload(env.addr, "foto.jpg", 2048, None)
        .await
        .expect("second upload");
    assert_eq!(second.0, 200);
    assert!(second.1.contains("foto (1).jpg"));

    assert_eq!(std::fs::metadata(env.masuk_dir.join("foto.jpg")).expect("orig").len(), 1024);
    assert_eq!(
        std::fs::metadata(env.masuk_dir.join("foto (1).jpg")).expect("dup").len(),
        2048
    );

    let trav = send_multipart_upload(env.addr, "../../rahasia.txt", 512, None)
        .await
        .expect("traversal upload");
    assert_eq!(trav.0, 200);
    assert!(env.masuk_dir.join("rahasia.txt").exists());

    env.cleanup().await;
}

#[tokio::test]
async fn interrupted_upload_cleans_part_file_and_marks_failed() {
    let env = TestEnv::new().await;

    let res = send_multipart_upload(
        env.addr,
        "video_putus.mp4",
        20 * 1024 * 1024,
        Some(2 * 1024 * 1024),
    )
    .await;
    assert!(res.is_none());

    tokio::time::sleep(Duration::from_millis(200)).await;

    assert!(!env.masuk_dir.join("video_putus.mp4").exists());
    let has_part = std::fs::read_dir(&env.masuk_dir)
        .expect("readdir")
        .flatten()
        .any(|e| e.file_name().to_string_lossy().ends_with(".part"));
    assert!(!has_part, "interrupted .part file must be removed");

    let snap = env.state.snapshot().await;
    let rec = snap
        .history
        .iter()
        .find(|r| r.filename == "video_putus.mp4")
        .expect("history entry exists");
    assert_eq!(rec.status, TransferStatus::Failed);

    env.cleanup().await;
}
