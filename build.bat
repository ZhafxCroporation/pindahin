@echo off
setlocal enabledelayedexpansion

echo ===================================================
echo   Pindahin — Test & Build Release Windows (.exe)
echo ===================================================

echo.
echo [1/4] Menjalankan cargo test -p pindahin-core...
cargo test -p pindahin-core
if errorlevel 1 (
    echo.
    echo [GAGAL] cargo test gagal! Proses build dihentikan.
    exit /b 1
)

echo.
echo [2/4] Menjalankan cargo clippy...
cargo clippy --workspace --all-targets -- -D warnings
if errorlevel 1 (
    echo.
    echo [GAGAL] cargo clippy menemukan masalah! Proses build dihentikan.
    exit /b 1
)

echo.
echo [3/4] Membangun aset frontend offline...
call npm install
if errorlevel 1 (
    echo [GAGAL] npm install gagal!
    exit /b 1
)
call npm run build
if errorlevel 1 (
    echo [GAGAL] npm run build gagal!
    exit /b 1
)

echo.
echo [4/4] Membangun rilis Windows .exe dengan Tauri v2...
call npx tauri build
if errorlevel 1 (
    echo [GAGAL] tauri build gagal!
    exit /b 1
)

echo.
echo ===================================================
echo   BUILD BERHASIL!
echo   - Binary:    src-tauri\target\release\pindahin.exe
echo   - Installer: src-tauri\target\release\bundle\nsis\Pindahin_0.1.0_x64-setup.exe
echo ===================================================
exit /b 0
