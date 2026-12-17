# Panduan Build Rilis Windows (.exe) — Pindahin

Proyek ini berisi aplikasi web preview aktif sekaligus kode sumber lengkap **Rust + Axum + Tauri v2** di folder `src-tauri/`.

## Prasyarat di Windows 10/11 64-bit
1. **Rust stable** (`rustup` + `cargo`)
2. **Microsoft C++ Build Tools** (Desktop development with C++ / MSVC)
3. **WebView2 Runtime** (sudah terpasang bawaan di Windows 11, atau unduh dari Microsoft untuk Windows 10)
4. **Node.js** & **Tauri CLI** (`npm install` + `cargo install tauri-cli` atau `npx tauri`)

## Langkah Verifikasi & Build `.exe` di Windows
Jalankan perintah berikut di folder root proyek pada Windows PowerShell / Terminal:

```powershell
# 1. Install dependensi frontend & build aset offline (Plus Jakarta Sans + Lucide)
npm install
npm run build

# 2. Jalankan pemeriksaan clippy (tanpa unwrap())
cd src-tauri
cargo clippy --all-targets -- -D warnings
cd ..

# 3. Build installer & binary release Windows 64-bit
npx tauri build
```

## Lokasi Output `.exe`
Setelah build selesai, file release akan tersedia di:
- Executable langsung: `src-tauri\target\release\pindahin.exe`
- Installer NSIS: `src-tauri\target\release\bundle\nsis\Pindahin_0.1.0_x64-setup.exe`
