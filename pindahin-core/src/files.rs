use std::collections::HashSet;
use std::path::Path;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum FileCategory {
    Foto,
    Video,
    Dokumen,
    Lainnya,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TransferDirection {
    Masuk,
    Keluar,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TransferStatus {
    Active,
    Completed,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferRecord {
    pub id: String,
    pub filename: String,
    pub size_bytes: u64,
    pub transferred_bytes: u64,
    pub direction: TransferDirection,
    pub category: FileCategory,
    pub status: TransferStatus,
    pub timestamp: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub size_bytes: u64,
    pub modified_at: String,
    pub category: FileCategory,
    pub folder: TransferDirection,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PocketSummary {
    pub category: FileCategory,
    pub count: usize,
    pub total_bytes: u64,
}

const RESERVED_WINDOWS: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

pub fn sanitize_filename(raw: &str) -> String {
    let cleaned = raw.replace('\0', "");
    let base = cleaned
        .split(['/', '\\'])
        .rfind(|s| !s.is_empty())
        .unwrap_or("");

    let mut base = if base == "." || base == ".." {
        String::new()
    } else {
        base.chars()
            .map(|ch| match ch {
                '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
                c if c.is_control() => '_',
                c => c,
            })
            .collect::<String>()
    };

    base = base
        .trim_start_matches('.')
        .trim()
        .trim_end_matches(['.', ' '])
        .to_string();

    if base.is_empty() {
        return "file_masuk".to_string();
    }

    let (mut stem, ext) = match base.rfind('.') {
        Some(idx) if idx > 0 => (base[..idx].to_string(), base[idx..].to_string()),
        _ => (base, String::new()),
    };

    if RESERVED_WINDOWS.contains(&stem.to_uppercase().as_str()) {
        stem = format!("_{stem}");
    }

    let max_stem = 200usize.saturating_sub(ext.len()).max(16);
    if stem.chars().count() > max_stem {
        stem = stem.chars().take(max_stem).collect();
    }

    format!("{stem}{ext}")
}

pub fn resolve_unique_filename(dir: &Path, raw_name: &str) -> String {
    let safe = sanitize_filename(raw_name);
    let mut existing = HashSet::new();

    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            if let Some(name) = entry.file_name().to_str() {
                existing.insert(name.to_lowercase());
            }
        }
    }

    if !existing.contains(&safe.to_lowercase()) {
        return safe;
    }

    let (stem, ext) = match safe.rfind('.') {
        Some(idx) if idx > 0 => (&safe[..idx], &safe[idx..]),
        _ => (safe.as_str(), ""),
    };

    for counter in 1..100_000u32 {
        let candidate = format!("{stem} ({counter}){ext}");
        if !existing.contains(&candidate.to_lowercase()) {
            return candidate;
        }
    }

    format!("{stem}_{}{ext}", chrono::Utc::now().timestamp())
}

pub fn categorize_filename(filename: &str) -> FileCategory {
    let ext = Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    match ext.as_str() {
        "jpg" | "jpeg" | "png" | "heic" | "heif" | "webp" | "gif" | "raw" | "dng" | "bmp"
        | "tiff" | "tif" => FileCategory::Foto,
        "mp4" | "mov" | "m4v" | "avi" | "mkv" | "webm" | "3gp" | "mts" => FileCategory::Video,
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "csv" | "md"
        | "rtf" | "pages" | "numbers" | "key" | "json" | "zip" => FileCategory::Dokumen,
        _ => FileCategory::Lainnya,
    }
}

pub fn compute_pockets(files: &[FileEntry]) -> Vec<PocketSummary> {
    let mut foto = PocketSummary {
        category: FileCategory::Foto,
        count: 0,
        total_bytes: 0,
    };
    let mut video = PocketSummary {
        category: FileCategory::Video,
        count: 0,
        total_bytes: 0,
    };
    let mut dokumen = PocketSummary {
        category: FileCategory::Dokumen,
        count: 0,
        total_bytes: 0,
    };
    let mut lainnya = PocketSummary {
        category: FileCategory::Lainnya,
        count: 0,
        total_bytes: 0,
    };

    for file in files {
        let bucket = match file.category {
            FileCategory::Foto => &mut foto,
            FileCategory::Video => &mut video,
            FileCategory::Dokumen => &mut dokumen,
            FileCategory::Lainnya => &mut lainnya,
        };
        bucket.count += 1;
        bucket.total_bytes = bucket.total_bytes.saturating_add(file.size_bytes);
    }

    vec![foto, video, dokumen, lainnya]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_blocks_traversal_and_reserved_names() {
        assert_eq!(sanitize_filename("../../etc/passwd"), "passwd");
        assert_eq!(sanitize_filename("..\\..\\Windows\\cmd.exe"), "cmd.exe");
        assert_eq!(sanitize_filename("foto:libur<2026>?.jpg"), "foto_libur_2026__.jpg");
        assert_eq!(sanitize_filename("CON.txt"), "_CON.txt");
        assert_eq!(sanitize_filename("..."), "file_masuk");
        assert_eq!(sanitize_filename(""), "file_masuk");
    }

    #[test]
    fn unique_filename_appends_counter_case_insensitively() {
        let tmp = std::env::temp_dir().join(format!("pindahin-files-test-{}", uuid::Uuid::new_v4()));
        let _ = std::fs::create_dir_all(&tmp);
        let _ = std::fs::write(tmp.join("foto.jpg"), b"1");
        let _ = std::fs::write(tmp.join("foto (1).jpg"), b"2");

        assert_eq!(resolve_unique_filename(&tmp, "foto.jpg"), "foto (2).jpg");
        assert_eq!(resolve_unique_filename(&tmp, "FOTO.JPG"), "FOTO (2).JPG");
        assert_eq!(resolve_unique_filename(&tmp, "baru.png"), "baru.png");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn categorizes_and_computes_pockets() {
        assert_eq!(categorize_filename("A.HEIC"), FileCategory::Foto);
        assert_eq!(categorize_filename("clip.MOV"), FileCategory::Video);
        assert_eq!(categorize_filename("slip.pdf"), FileCategory::Dokumen);
        assert_eq!(categorize_filename("blob.bin"), FileCategory::Lainnya);

        let entries = vec![
            FileEntry {
                name: "a.jpg".into(),
                size_bytes: 1000,
                modified_at: "".into(),
                category: FileCategory::Foto,
                folder: TransferDirection::Masuk,
            },
            FileEntry {
                name: "b.mp4".into(),
                size_bytes: 5000,
                modified_at: "".into(),
                category: FileCategory::Video,
                folder: TransferDirection::Masuk,
            },
        ];
        let pockets = compute_pockets(&entries);
        assert_eq!(pockets[0].count, 1);
        assert_eq!(pockets[0].total_bytes, 1000);
        assert_eq!(pockets[1].count, 1);
        assert_eq!(pockets[1].total_bytes, 5000);
    }
}
