use std::net::{IpAddr, Ipv4Addr, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use chrono::{DateTime, Utc};
use directories::UserDirs;
use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, oneshot, Mutex};

use crate::files::{
    categorize_filename, compute_pockets, FileEntry, PocketSummary, TransferDirection,
    TransferRecord, TransferStatus,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionSnapshot {
    pub ip: String,
    pub port: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub port: u16,
    pub masuk_dir: String,
    pub keluar_dir: String,
    #[serde(default)]
    pub welcome_seen: bool,
    pub tutorial_completed: bool,
    pub firewall_configured: bool,
    pub firewall_port: Option<u16>,
    pub baseline_snapshot: Option<ConnectionSnapshot>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LastUploadNotification {
    pub id: String,
    pub filename: String,
    pub size_bytes: u64,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSnapshot {
    pub config: AppConfig,
    pub server_running: bool,
    pub server_error: Option<String>,
    pub local_ip: String,
    pub connection_changed: bool,
    pub pockets: Vec<PocketSummary>,
    pub history: Vec<TransferRecord>,
    pub masuk_files: Vec<FileEntry>,
    pub keluar_files: Vec<FileEntry>,
    pub last_upload: Option<LastUploadNotification>,
}

pub fn detect_lan_ipv4() -> Ipv4Addr {
    if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = socket.local_addr() {
                if let IpAddr::V4(v4) = addr.ip() {
                    if !v4.is_loopback() {
                        return v4;
                    }
                }
            }
        }
    }
    Ipv4Addr::LOCALHOST
}

pub struct PindahinInner {
    pub config_path: PathBuf,
    pub history_path: PathBuf,
    pub config: AppConfig,
    pub history: Vec<TransferRecord>,
    pub server_running: bool,
    pub server_error: Option<String>,
    pub last_upload: Option<LastUploadNotification>,
    pub shutdown_tx: Option<oneshot::Sender<()>>,
    pub change_tx: broadcast::Sender<()>,
}

#[derive(Clone)]
pub struct SharedState(pub Arc<Mutex<PindahinInner>>);

impl SharedState {
    pub fn load_or_init(app_data_dir: PathBuf) -> Result<Self, String> {
        std::fs::create_dir_all(&app_data_dir)
            .map_err(|e| format!("Gagal membuat folder data aplikasi: {e}"))?;

        let downloads_base = UserDirs::new()
            .and_then(|u| u.download_dir().map(Path::to_path_buf))
            .unwrap_or_else(|| app_data_dir.join("Downloads"));

        let default_masuk = downloads_base.join("KirimKePC").join("Masuk");
        let default_keluar = downloads_base.join("KirimKePC").join("Keluar");
        let config_path = app_data_dir.join("config.json");
        let history_path = app_data_dir.join("history.json");

        let lan_ip = detect_lan_ipv4().to_string();

        let config: AppConfig = if config_path.exists() {
            let raw = std::fs::read_to_string(&config_path)
                .map_err(|e| format!("Gagal membaca config.json: {e}"))?;
            serde_json::from_str(&raw).unwrap_or(AppConfig {
                port: 8765,
                masuk_dir: default_masuk.to_string_lossy().to_string(),
                keluar_dir: default_keluar.to_string_lossy().to_string(),
                welcome_seen: false,
                tutorial_completed: false,
                firewall_configured: false,
                firewall_port: None,
                baseline_snapshot: Some(ConnectionSnapshot {
                    ip: lan_ip,
                    port: 8765,
                }),
            })
        } else {
            let cfg = AppConfig {
                port: 8765,
                masuk_dir: default_masuk.to_string_lossy().to_string(),
                keluar_dir: default_keluar.to_string_lossy().to_string(),
                welcome_seen: false,
                tutorial_completed: false,
                firewall_configured: false,
                firewall_port: None,
                baseline_snapshot: Some(ConnectionSnapshot {
                    ip: lan_ip,
                    port: 8765,
                }),
            };
            let serialized = serde_json::to_string_pretty(&cfg)
                .map_err(|e| format!("Gagal serialisasi konfigurasi: {e}"))?;
            std::fs::write(&config_path, serialized)
                .map_err(|e| format!("Gagal menyimpan config.json: {e}"))?;
            cfg
        };

        std::fs::create_dir_all(&config.masuk_dir)
            .map_err(|e| format!("Gagal membuat folder Masuk: {e}"))?;
        std::fs::create_dir_all(&config.keluar_dir)
            .map_err(|e| format!("Gagal membuat folder Keluar: {e}"))?;

        cleanup_part_files(Path::new(&config.masuk_dir));
        cleanup_part_files(Path::new(&config.keluar_dir));

        let mut history: Vec<TransferRecord> = if history_path.exists() {
            std::fs::read_to_string(&history_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default()
        } else {
            Vec::new()
        };

        for item in &mut history {
            if item.status == TransferStatus::Active {
                item.status = TransferStatus::Failed;
                item.error_message = Some("Transfer terhenti sebelum selesai.".to_string());
            }
        }

        let (change_tx, _) = broadcast::channel(64);

        Ok(Self(Arc::new(Mutex::new(PindahinInner {
            config_path,
            history_path,
            config,
            history,
            server_running: false,
            server_error: None,
            last_upload: None,
            shutdown_tx: None,
            change_tx,
        }))))
    }

    pub async fn subscribe_changes(&self) -> broadcast::Receiver<()> {
        let guard = self.0.lock().await;
        guard.change_tx.subscribe()
    }

    pub fn notify_locked(inner: &PindahinInner) {
        let _ = inner.change_tx.send(());
    }

    pub async fn snapshot(&self) -> AppSnapshot {
        let guard = self.0.lock().await;
        let local_ip = detect_lan_ipv4().to_string();
        let masuk_files = list_folder_files(Path::new(&guard.config.masuk_dir), TransferDirection::Masuk);
        let keluar_files = list_folder_files(Path::new(&guard.config.keluar_dir), TransferDirection::Keluar);
        let pockets = compute_pockets(&masuk_files);

        let connection_changed = match &guard.config.baseline_snapshot {
            Some(base) => base.ip != local_ip || base.port != guard.config.port,
            None => false,
        };

        AppSnapshot {
            config: guard.config.clone(),
            server_running: guard.server_running,
            server_error: guard.server_error.clone(),
            local_ip,
            connection_changed,
            pockets,
            history: guard.history.clone(),
            masuk_files,
            keluar_files,
            last_upload: guard.last_upload.clone(),
        }
    }
}

pub fn save_config_sync(path: &Path, cfg: &AppConfig) -> Result<(), String> {
    let data = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Gagal serialisasi config: {e}"))?;
    std::fs::write(path, data).map_err(|e| format!("Gagal menulis config.json: {e}"))
}

pub fn save_history_sync(path: &Path, history: &[TransferRecord]) -> Result<(), String> {
    let limit = history.len().min(500);
    let data = serde_json::to_string_pretty(&history[..limit])
        .map_err(|e| format!("Gagal serialisasi riwayat: {e}"))?;
    std::fs::write(path, data).map_err(|e| format!("Gagal menulis history.json: {e}"))
}

pub fn list_folder_files(dir: &Path, folder: TransferDirection) -> Vec<FileEntry> {
    let mut entries_out = Vec::new();
    let Ok(read_dir) = std::fs::read_dir(dir) else {
        return entries_out;
    };

    for entry in read_dir.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        if name.starts_with('.') || name.ends_with(".part") {
            continue;
        }
        if let Ok(meta) = entry.metadata() {
            let modified_at = meta
                .modified()
                .ok()
                .map(|t| {
                    let dt: DateTime<Utc> = t.into();
                    dt.to_rfc3339()
                })
                .unwrap_or_else(|| Utc::now().to_rfc3339());

            entries_out.push(FileEntry {
                category: categorize_filename(&name),
                name,
                size_bytes: meta.len(),
                modified_at,
                folder,
            });
        }
    }

    entries_out.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
    entries_out
}

fn cleanup_part_files(dir: &Path) {
    if let Ok(read_dir) = std::fs::read_dir(dir) {
        for entry in read_dir.flatten() {
            if let Some(name) = entry.file_name().to_str() {
                if name.ends_with(".part") {
                    let _ = std::fs::remove_file(entry.path());
                }
            }
        }
    }
}
