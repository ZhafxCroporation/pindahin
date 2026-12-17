use std::net::{IpAddr, SocketAddr};
use std::path::{Path, PathBuf};

use axum::body::Body;
use axum::extract::{DefaultBodyLimit, Multipart, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::Utc;
use serde::Serialize;
use tokio::io::AsyncWriteExt;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tokio_util::io::ReaderStream;
use uuid::Uuid;

use crate::files::{
    categorize_filename, resolve_unique_filename, TransferDirection, TransferRecord,
    TransferStatus,
};
use crate::state::{
    detect_lan_ipv4, list_folder_files, save_history_sync, LastUploadNotification, SharedState,
};

#[derive(Serialize)]
struct ApiErrorBody {
    ok: bool,
    error: String,
}

#[derive(Serialize)]
struct UploadSuccessBody {
    ok: bool,
    count: usize,
    files: Vec<UploadedFileMeta>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UploadedFileMeta {
    filename: String,
    size_bytes: u64,
}

struct PartFileGuard {
    path: Option<PathBuf>,
    state: SharedState,
    record_id: String,
}

impl PartFileGuard {
    fn disarm(mut self) {
        self.path = None;
    }
}

impl Drop for PartFileGuard {
    fn drop(&mut self) {
        if let Some(part_path) = self.path.take() {
            let _ = std::fs::remove_file(&part_path);
            let state = self.state.clone();
            let record_id = self.record_id.clone();
            tokio::spawn(async move {
                let mut guard = state.0.lock().await;
                if let Some(rec) = guard.history.iter_mut().find(|r| r.id == record_id) {
                    if rec.status == TransferStatus::Active {
                        rec.status = TransferStatus::Failed;
                        rec.error_message =
                            Some("Koneksi terputus sebelum upload selesai.".to_string());
                        let _ = save_history_sync(&guard.history_path, &guard.history);
                        SharedState::notify_locked(&guard);
                    }
                }
            });
        }
    }
}

fn json_error(status: StatusCode, message: impl Into<String>) -> Response {
    (
        status,
        Json(ApiErrorBody {
            ok: false,
            error: message.into(),
        }),
    )
        .into_response()
}

async fn ensure_server_running(state: &SharedState) -> Result<(), Response> {
    let guard = state.0.lock().await;
    if !guard.server_running {
        return Err(json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Server Pindahin sedang berhenti. Klik tombol Mulai di PC terlebih dahulu.",
        ));
    }
    Ok(())
}

async fn handle_upload(
    State(state): State<SharedState>,
    mut multipart: Multipart,
) -> Response {
    if let Err(resp) = ensure_server_running(&state).await {
        return resp;
    }

    let masuk_dir = {
        let guard = state.0.lock().await;
        PathBuf::from(&guard.config.masuk_dir)
    };

    if let Err(e) = tokio::fs::create_dir_all(&masuk_dir).await {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Gagal mengakses folder Masuk: {e}"),
        );
    }

    let mut uploaded = Vec::new();

    loop {
        let next_field = match multipart.next_field().await {
            Ok(Some(f)) => f,
            Ok(None) => break,
            Err(e) => {
                return json_error(
                    StatusCode::BAD_REQUEST,
                    format!("Gagal membaca data multipart: {e}"),
                );
            }
        };

        if next_field.name() != Some("file") {
            continue;
        }

        let raw_name = next_field.file_name().unwrap_or("file_iphone").to_string();
        let unique_name = resolve_unique_filename(&masuk_dir, &raw_name);
        let part_name = format!(".{}.{}.part", unique_name, Uuid::new_v4());
        let part_path = masuk_dir.join(part_name);
        let record_id = Uuid::new_v4().to_string();

        {
            let mut guard = state.0.lock().await;
            guard.history.insert(
                0,
                TransferRecord {
                    id: record_id.clone(),
                    filename: unique_name.clone(),
                    size_bytes: 0,
                    transferred_bytes: 0,
                    direction: TransferDirection::Masuk,
                    category: categorize_filename(&unique_name),
                    status: TransferStatus::Active,
                    timestamp: Utc::now().to_rfc3339(),
                    error_message: None,
                },
            );
            SharedState::notify_locked(&guard);
        }

        let part_guard = PartFileGuard {
            path: Some(part_path.clone()),
            state: state.clone(),
            record_id: record_id.clone(),
        };

        let mut file = match tokio::fs::File::create(&part_path).await {
            Ok(f) => f,
            Err(e) => {
                return json_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Gagal membuat file sementara .part: {e}"),
                );
            }
        };

        let mut bytes_written: u64 = 0;
        let mut field = next_field;
        let mut last_progress_notify = std::time::Instant::now();
        let progress_interval = std::time::Duration::from_millis(100);

        while let Some(chunk_res) = match field.chunk().await {
            Ok(Some(chunk)) => Some(Ok(chunk)),
            Ok(None) => None,
            Err(e) => Some(Err(e)),
        } {
            let chunk = match chunk_res {
                Ok(c) => c,
                Err(e) => {
                    return json_error(
                        StatusCode::BAD_REQUEST,
                        format!("Stream upload terputus: {e}"),
                    );
                }
            };

            if let Err(e) = file.write_all(&chunk).await {
                return json_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Gagal menulis file ke disk: {e}"),
                );
            }

            bytes_written = bytes_written.saturating_add(chunk.len() as u64);
            if last_progress_notify.elapsed() >= progress_interval {
                last_progress_notify = std::time::Instant::now();
                let mut guard = state.0.lock().await;
                if let Some(rec) = guard.history.iter_mut().find(|r| r.id == record_id) {
                    rec.transferred_bytes = bytes_written;
                    rec.size_bytes = bytes_written;
                }
                SharedState::notify_locked(&guard);
            }
        }

        if let Err(e) = file.flush().await {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Gagal flush file ke disk: {e}"),
            );
        }
        drop(file);

        let final_name = resolve_unique_filename(&masuk_dir, &raw_name);
        let final_path = masuk_dir.join(&final_name);

        if let Err(e) = tokio::fs::rename(&part_path, &final_path).await {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Gagal menyimpan file final: {e}"),
            );
        }

        part_guard.disarm();

        let now_iso = Utc::now().to_rfc3339();
        {
            let mut guard = state.0.lock().await;
            if let Some(rec) = guard.history.iter_mut().find(|r| r.id == record_id) {
                rec.filename = final_name.clone();
                rec.size_bytes = bytes_written;
                rec.transferred_bytes = bytes_written;
                rec.status = TransferStatus::Completed;
                rec.timestamp = now_iso.clone();
            }
            guard.last_upload = Some(LastUploadNotification {
                id: record_id,
                filename: final_name.clone(),
                size_bytes: bytes_written,
                timestamp: now_iso,
            });
            let _ = save_history_sync(&guard.history_path, &guard.history);
            SharedState::notify_locked(&guard);
        }

        uploaded.push(UploadedFileMeta {
            filename: final_name,
            size_bytes: bytes_written,
        });
    }

    if uploaded.is_empty() {
        return json_error(
            StatusCode::BAD_REQUEST,
            "Field multipart bernama \"file\" tidak ditemukan pada request.",
        );
    }

    (
        StatusCode::OK,
        Json(UploadSuccessBody {
            ok: true,
            count: uploaded.len(),
            files: uploaded,
        }),
    )
        .into_response()
}

async fn handle_download(State(state): State<SharedState>) -> Response {
    if let Err(resp) = ensure_server_running(&state).await {
        return resp;
    }

    let keluar_dir = {
        let guard = state.0.lock().await;
        PathBuf::from(&guard.config.keluar_dir)
    };

    let files = list_folder_files(&keluar_dir, TransferDirection::Keluar);
    let Some(newest) = files.into_iter().next() else {
        return json_error(
            StatusCode::NOT_FOUND,
            "Folder Keluar kosong. Tambahkan file lewat tombol \"Kirim ke iPhone\" di PC terlebih dahulu.",
        );
    };

    let file_path = Path::new(&keluar_dir).join(&newest.name);
    let file = match tokio::fs::File::open(&file_path).await {
        Ok(f) => f,
        Err(e) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Gagal membuka file di folder Keluar: {e}"),
            );
        }
    };

    {
        let mut guard = state.0.lock().await;
        guard.history.insert(
            0,
            TransferRecord {
                id: Uuid::new_v4().to_string(),
                filename: newest.name.clone(),
                size_bytes: newest.size_bytes,
                transferred_bytes: newest.size_bytes,
                direction: TransferDirection::Keluar,
                category: categorize_filename(&newest.name),
                status: TransferStatus::Completed,
                timestamp: Utc::now().to_rfc3339(),
                error_message: None,
            },
        );
        let _ = save_history_sync(&guard.history_path, &guard.history);
    }

    let stream = ReaderStream::new(file);
    let body = Body::from_stream(stream);
    let mut response = Response::new(body);
    let headers_mut = response.headers_mut();
    headers_mut.insert(
        header::CONTENT_TYPE,
        header::HeaderValue::from_static("application/octet-stream"),
    );
    if let Ok(len_val) = header::HeaderValue::from_str(&newest.size_bytes.to_string()) {
        headers_mut.insert(header::CONTENT_LENGTH, len_val);
    }
    if let Ok(disp) = header::HeaderValue::from_str(&format!(
        "attachment; filename=\"{}\"",
        newest.name.replace('"', "_")
    )) {
        headers_mut.insert(header::CONTENT_DISPOSITION, disp);
    }

    response
}

pub fn build_router(state: SharedState) -> Router {
    Router::new()
        .route("/upload", post(handle_upload))
        .route("/download", get(handle_download))
        .layer(DefaultBodyLimit::disable())
        .with_state(state)
}

pub async fn start_axum_server(state: SharedState) -> Result<SocketAddr, String> {
    let lan_ip = detect_lan_ipv4();
    let port = {
        let guard = state.0.lock().await;
        guard.config.port
    };
    start_axum_server_on(state, SocketAddr::new(IpAddr::V4(lan_ip), port)).await
}

pub async fn start_axum_server_on(
    state: SharedState,
    bind_addr: SocketAddr,
) -> Result<SocketAddr, String> {
    stop_axum_server(&state).await;

    let listener = match TcpListener::bind(bind_addr).await {
        Ok(l) => l,
        Err(e) => {
            let msg = format!("Gagal menjalankan server pada {bind_addr}: {e}");
            let mut guard = state.0.lock().await;
            guard.server_running = false;
            guard.server_error = Some(msg.clone());
            return Err(msg);
        }
    };

    let local_addr = listener
        .local_addr()
        .map_err(|e| format!("Gagal membaca alamat lokal listener: {e}"))?;

    let (tx, rx) = oneshot::channel::<()>();
    {
        let mut guard = state.0.lock().await;
        guard.server_running = true;
        guard.server_error = None;
        guard.shutdown_tx = Some(tx);
    }

    let app = build_router(state.clone());

    tokio::spawn(async move {
        let server = axum::serve(listener, app).with_graceful_shutdown(async {
            let _ = rx.await;
        });

        if let Err(e) = server.await {
            let mut guard = state.0.lock().await;
            guard.server_running = false;
            guard.server_error = Some(format!("Server transfer berhenti karena error: {e}"));
        }
    });

    Ok(local_addr)
}

pub async fn stop_axum_server(state: &SharedState) {
    let tx_opt = {
        let mut guard = state.0.lock().await;
        guard.server_running = false;
        guard.shutdown_tx.take()
    };
    if let Some(tx) = tx_opt {
        let _ = tx.send(());
    }
}
