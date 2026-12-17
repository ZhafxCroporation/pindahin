#![deny(clippy::unwrap_used)]

use std::path::Path;

use pindahin_core::files::{
    categorize_filename, resolve_unique_filename, sanitize_filename, TransferDirection,
    TransferRecord, TransferStatus,
};
use pindahin_core::firewall::add_private_firewall_rule;
use pindahin_core::server::{start_axum_server, stop_axum_server};
use pindahin_core::state::{
    save_config_sync, save_history_sync, AppSnapshot, ConnectionSnapshot, LastUploadNotification,
    SharedState,
};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPayload {
    pub port: Option<u16>,
    pub masuk_dir: Option<String>,
    pub keluar_dir: Option<String>,
    pub welcome_seen: Option<bool>,
    pub tutorial_completed: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FirewallResponse {
    pub command: String,
    pub note: String,
    pub snapshot: AppSnapshot,
}

#[tauri::command]
async fn get_app_state(state: State<'_, SharedState>) -> Result<AppSnapshot, String> {
    Ok(state.snapshot().await)
}

#[tauri::command]
async fn start_server(state: State<'_, SharedState>) -> Result<AppSnapshot, String> {
    start_axum_server(state.inner().clone()).await?;
    Ok(state.snapshot().await)
}

#[tauri::command]
async fn stop_server(state: State<'_, SharedState>) -> Result<AppSnapshot, String> {
    stop_axum_server(state.inner()).await;
    Ok(state.snapshot().await)
}

#[tauri::command]
async fn update_settings(
    state: State<'_, SharedState>,
    payload: SettingsPayload,
) -> Result<AppSnapshot, String> {
    let mut restart_needed = false;
    let was_running;

    {
        let mut guard = state.0.lock().await;
        was_running = guard.server_running;

        if let Some(port) = payload.port {
            if port < 1024 {
                return Err("Port harus berada di antara 1024 dan 65535.".to_string());
            }
            if port != guard.config.port {
                guard.config.port = port;
                restart_needed = true;
            }
        }

        if let Some(masuk) = payload.masuk_dir {
            let trimmed = masuk.trim().to_string();
            if !trimmed.is_empty() {
                std::fs::create_dir_all(Path::new(&trimmed))
                    .map_err(|e| format!("Folder Masuk tidak dapat dibuat: {e}"))?;
                guard.config.masuk_dir = trimmed;
            }
        }

        if let Some(keluar) = payload.keluar_dir {
            let trimmed = keluar.trim().to_string();
            if !trimmed.is_empty() {
                std::fs::create_dir_all(Path::new(&trimmed))
                    .map_err(|e| format!("Folder Keluar tidak dapat dibuat: {e}"))?;
                guard.config.keluar_dir = trimmed;
            }
        }

        if let Some(seen) = payload.welcome_seen {
            guard.config.welcome_seen = seen;
        }

        if let Some(done) = payload.tutorial_completed {
            guard.config.tutorial_completed = done;
        }

        save_config_sync(&guard.config_path, &guard.config)?;
    }

    if restart_needed && was_running {
        start_axum_server(state.inner().clone()).await?;
    }

    Ok(state.snapshot().await)
}

#[tauri::command]
async fn acknowledge_baseline(state: State<'_, SharedState>) -> Result<AppSnapshot, String> {
    let snap_before = state.snapshot().await;
    {
        let mut guard = state.0.lock().await;
        guard.config.baseline_snapshot = Some(ConnectionSnapshot {
            ip: snap_before.local_ip,
            port: guard.config.port,
        });
        save_config_sync(&guard.config_path, &guard.config)?;
    }
    Ok(state.snapshot().await)
}

#[tauri::command]
async fn configure_firewall(state: State<'_, SharedState>) -> Result<FirewallResponse, String> {
    let port = {
        let guard = state.0.lock().await;
        guard.config.port
    };

    let command = add_private_firewall_rule(port)?;

    {
        let mut guard = state.0.lock().await;
        guard.config.firewall_configured = true;
        guard.config.firewall_port = Some(port);
        save_config_sync(&guard.config_path, &guard.config)?;
    }

    Ok(FirewallResponse {
        command,
        note: format!("Aturan Windows Firewall untuk port {port} (profil Private) berhasil ditambahkan."),
        snapshot: state.snapshot().await,
    })
}

#[tauri::command]
async fn open_folder(
    app: tauri::AppHandle,
    state: State<'_, SharedState>,
    folder: String,
) -> Result<(), String> {
    let dir = {
        let guard = state.0.lock().await;
        match folder.as_str() {
            "masuk" => guard.config.masuk_dir.clone(),
            "keluar" => guard.config.keluar_dir.clone(),
            _ => return Err("Folder tidak valid.".to_string()),
        }
    };

    app.opener()
        .open_path(dir, None::<&str>)
        .map_err(|e| format!("Gagal membuka folder di Explorer: {e}"))
}

#[tauri::command]
async fn send_file_to_keluar(
    state: State<'_, SharedState>,
    filename: String,
    bytes: Vec<u8>,
) -> Result<AppSnapshot, String> {
    let (keluar_dir, history_path) = {
        let guard = state.0.lock().await;
        (guard.config.keluar_dir.clone(), guard.history_path.clone())
    };
    let dir_path = Path::new(&keluar_dir);
    std::fs::create_dir_all(dir_path).map_err(|e| format!("Gagal mengakses folder Keluar: {e}"))?;

    let unique_name = resolve_unique_filename(dir_path, &filename);
    let part_path = dir_path.join(format!(".{unique_name}.part"));
    let final_path = dir_path.join(&unique_name);

    std::fs::write(&part_path, &bytes).map_err(|e| format!("Gagal menulis file sementara: {e}"))?;
    std::fs::rename(&part_path, &final_path).map_err(|e| {
        let _ = std::fs::remove_file(&part_path);
        format!("Gagal menyimpan file ke Keluar: {e}")
    })?;

    {
        let mut guard = state.0.lock().await;
        guard.history.insert(
            0,
            TransferRecord {
                id: uuid::Uuid::new_v4().to_string(),
                filename: unique_name.clone(),
                size_bytes: bytes.len() as u64,
                transferred_bytes: bytes.len() as u64,
                direction: TransferDirection::Keluar,
                category: categorize_filename(&unique_name),
                status: TransferStatus::Completed,
                timestamp: chrono::Utc::now().to_rfc3339(),
                error_message: None,
            },
        );
        let _ = save_history_sync(&history_path, &guard.history);
    }

    Ok(state.snapshot().await)
}

#[tauri::command]
async fn delete_folder_file(
    state: State<'_, SharedState>,
    folder: String,
    filename: String,
) -> Result<AppSnapshot, String> {
    let dir = {
        let guard = state.0.lock().await;
        match folder.as_str() {
            "masuk" => guard.config.masuk_dir.clone(),
            "keluar" => guard.config.keluar_dir.clone(),
            _ => return Err("Folder tidak dikenal.".to_string()),
        }
    };
    let safe = sanitize_filename(&filename);
    let target = Path::new(&dir).join(safe);
    if target.exists() {
        std::fs::remove_file(&target).map_err(|e| format!("Gagal menghapus file: {e}"))?;
    }
    Ok(state.snapshot().await)
}

#[tauri::command]
async fn trigger_tutorial_test_upload(state: State<'_, SharedState>) -> Result<AppSnapshot, String> {
    let (masuk_dir, history_path) = {
        let guard = state.0.lock().await;
        if !guard.server_running {
            return Err("Server belum aktif. Klik Mulai Server terlebih dahulu.".to_string());
        }
        (guard.config.masuk_dir.clone(), guard.history_path.clone())
    };
    let dir_path = Path::new(&masuk_dir);
    let unique = resolve_unique_filename(dir_path, "Tes_Foto_iPhone.jpg");
    let data = b"Pindahin iPhone shortcut test upload";
    std::fs::write(dir_path.join(&unique), data)
        .map_err(|e| format!("Gagal menulis file tes: {e}"))?;

    let now_iso = chrono::Utc::now().to_rfc3339();
    let rec_id = uuid::Uuid::new_v4().to_string();
    {
        let mut guard = state.0.lock().await;
        guard.history.insert(
            0,
            TransferRecord {
                id: rec_id.clone(),
                filename: unique.clone(),
                size_bytes: data.len() as u64,
                transferred_bytes: data.len() as u64,
                direction: TransferDirection::Masuk,
                category: categorize_filename(&unique),
                status: TransferStatus::Completed,
                timestamp: now_iso.clone(),
                error_message: None,
            },
        );
        guard.last_upload = Some(LastUploadNotification {
            id: rec_id,
            filename: unique,
            size_bytes: data.len() as u64,
            timestamp: now_iso,
        });
        let _ = save_history_sync(&history_path, &guard.history);
    }
    Ok(state.snapshot().await)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| Box::<dyn std::error::Error>::from(format!("Gagal membaca AppData: {e}")))?;

            let shared_state = SharedState::load_or_init(app_data_dir)
                .map_err(|e| Box::<dyn std::error::Error>::from(e))?;

            app.manage(shared_state.clone());

            let app_handle = app.handle().clone();
            let event_state = shared_state.clone();
            tauri::async_runtime::spawn(async move {
                let mut rx = event_state.subscribe_changes().await;
                let mut last_emit = std::time::Instant::now() - std::time::Duration::from_millis(200);
                while rx.recv().await.is_ok() {
                    if last_emit.elapsed() < std::time::Duration::from_millis(100) {
                        tokio::time::sleep(std::time::Duration::from_millis(100) - last_emit.elapsed()).await;
                        while rx.try_recv().is_ok() {}
                    }
                    last_emit = std::time::Instant::now();
                    let snap = event_state.snapshot().await;
                    let _ = app_handle.emit("pindahin-state", snap);
                }
            });

            tauri::async_runtime::spawn(async move {
                let _ = start_axum_server(shared_state).await;
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_state,
            start_server,
            stop_server,
            update_settings,
            acknowledge_baseline,
            configure_firewall,
            open_folder,
            send_file_to_keluar,
            delete_folder_file,
            trigger_tutorial_test_upload,
        ])
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| {
            eprintln!("Gagal menjalankan Tauri Pindahin: {e}");
        });
}
