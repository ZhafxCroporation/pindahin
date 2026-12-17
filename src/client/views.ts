import {
  buildServerBaseUrl,
  computeVirtualSlice,
  filterTransfers,
  flattenGroupedForVirtualList,
  formatBytes,
  formatTimeHHMM,
  groupTransfersByDate,
  type FileCategory,
  type FileEntry,
  type TransferDirection,
  type TransferRecord,
} from '../shared/transferLogic';
import type { AppSnapshot } from './bridge';
import { iconSvg, type IconName } from './icons';
import { renderIphoneMockup } from './iphoneMockup';
import { renderQrSvg } from './qr';

export type PageId = 'welcome' | 'beranda' | 'riwayat' | 'tutorial' | 'pengaturan';

export interface UiState {
  page: PageId;
  loading: boolean;
  riwayatQuery: string;
  riwayatDirection: 'all' | TransferDirection;
  riwayatCategory: 'all' | FileCategory;
  riwayatScrollTop: number;
  tutorialStep: number;
  step4BaselineUploadId: string | null;
  step4CompletedFilename: string | null;
  step4ConfettiPlayed: boolean;
  newTransferIds: Set<string>;
  justCompletedIds: Set<string>;
  portDraft: string;
  masukDraft: string;
  keluarDraft: string;
  uiError: string | null;
  toast: string | null;
  folderDrawer: 'masuk' | 'keluar' | null;
  firewallModalOpen: boolean;
  firewallCommandPreview: string | null;
  qrModalOpen: boolean;
  dragOver: boolean;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function categoryIcon(cat: FileCategory): IconName {
  switch (cat) {
    case 'Foto':
      return 'image';
    case 'Video':
      return 'video';
    case 'Dokumen':
      return 'fileText';
    default:
      return 'file';
  }
}

function categoryToneClass(cat: FileCategory): string {
  switch (cat) {
    case 'Foto':
      return 'tone-foto';
    case 'Video':
      return 'tone-video';
    case 'Dokumen':
      return 'tone-dokumen';
    default:
      return 'tone-lainnya';
  }
}

function renderCheckDrawSvg(): string {
  return `
    <svg class="check-draw-svg" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path class="check-draw-path" d="M3.5 8.5L6.5 11.5L12.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  `;
}

export function renderTransferRow(item: TransferRecord, ui?: UiState): string {
  const icon = categoryIcon(item.category);
  const time = formatTimeHHMM(item.timestamp);
  const ratio =
    item.sizeBytes > 0 ? Math.min(1, Math.max(0.02, item.transferredBytes / item.sizeBytes)) : 0;
  const pct = Math.round(ratio * 100);
  const isNew = ui?.newTransferIds.has(item.id) ?? false;
  const justDone = ui?.justCompletedIds.has(item.id) ?? false;

  let statusLabel: string = item.direction;
  let dirClass = item.direction === 'Masuk' ? 'is-masuk' : 'is-keluar';
  if (item.status === 'failed') {
    statusLabel = 'Gagal';
    dirClass = 'is-failed';
  } else if (item.status === 'active') {
    statusLabel = `${item.direction} · ${pct}%`;
  }

  return `
    <div class="transfer-row ${isNew ? 'anim-enter-row' : ''}" data-testid="transfer-row">
      <div class="transfer-icon">${iconSvg(icon, 18)}</div>
      <div class="transfer-main">
        <div class="transfer-name" title="${escapeHtml(item.filename)}">${escapeHtml(item.filename)}</div>
        <div class="transfer-meta">
          <span>${escapeHtml(item.category)}</span>
          <span aria-hidden="true">·</span>
          <span class="tabular-nums">${time}</span>
          ${item.errorMessage ? `<span aria-hidden="true">·</span><span style="color:var(--danger-text);">${escapeHtml(item.errorMessage)}</span>` : ''}
        </div>
        ${
          item.status === 'active'
            ? `<div class="progress-track" aria-label="Progres transfer ${pct}%"><div class="progress-fill" style="transform: scaleX(${ratio.toFixed(4)})"></div></div>`
            : ''
        }
      </div>
      <div class="transfer-right">
        <span class="transfer-size tabular-nums">${formatBytes(item.sizeBytes)}</span>
        <span class="transfer-dir ${dirClass}">
          ${item.status === 'completed' && justDone ? renderCheckDrawSvg() : ''}
          <span>${escapeHtml(statusLabel)}</span>
        </span>
      </div>
    </div>
  `;
}

function renderSkeletonRows(count = 4): string {
  return `
    <div class="skeleton-list" aria-busy="true" aria-label="Memuat data transfer">
      ${Array.from(
        { length: count },
        () => `
        <div class="skeleton-row">
          <div class="skeleton-bar" style="height:38px;border-radius:12px;"></div>
          <div style="display:flex;flex-direction:column;gap:6px;">
            <div class="skeleton-bar" style="width:58%;"></div>
            <div class="skeleton-bar" style="width:34%;height:9px;"></div>
          </div>
          <div class="skeleton-bar" style="width:54px;justify-self:end;"></div>
        </div>
      `
      ).join('')}
    </div>
  `;
}

function renderWelcomeIllustration(): string {
  return `
    <svg class="welcome-illustration" viewBox="0 0 320 190" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <ellipse cx="160" cy="108" rx="116" ry="62" fill="#CCFBF1" fill-opacity="0.55" />
      <circle cx="88" cy="52" r="24" fill="#5EEAD4" fill-opacity="0.35" />
      <circle cx="242" cy="142" r="18" fill="#14B8A6" fill-opacity="0.18" />

      <rect x="128" y="42" width="140" height="94" rx="14" fill="#FFFFFF" stroke="#0B3D3B" stroke-width="2.5" />
      <rect x="136" y="50" width="124" height="72" rx="8" fill="#F0FDFA" />
      <path d="M180 136H216L222 148H174L180 136Z" fill="#115E59" />
      <rect x="160" y="148" width="76" height="5" rx="2.5" fill="#0B3D3B" />

      <rect x="150" y="60" width="38" height="38" rx="6" fill="#FFFFFF" stroke="#CBE5E3" stroke-width="1.5" />
      <rect x="155" y="65" width="10" height="10" rx="2" fill="#0B3D3B" />
      <rect x="173" y="65" width="10" height="10" rx="2" fill="#0B3D3B" />
      <rect x="155" y="83" width="10" height="10" rx="2" fill="#0B3D3B" />
      <rect x="169" y="79" width="6" height="6" rx="1" fill="#14B8A6" />
      <rect x="177" y="85" width="6" height="8" rx="1" fill="#0B3D3B" />
      <rect x="196" y="64" width="52" height="8" rx="4" fill="#0B3D3B" fill-opacity="0.75" />
      <rect x="196" y="78" width="38" height="7" rx="3.5" fill="#14B8A6" fill-opacity="0.65" />
      <rect x="196" y="92" width="46" height="14" rx="7" fill="#115E59" />

      <path d="M108 76C122 61 138 56 150 56" stroke="#14B8A6" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="5 5" />
      <circle cx="128" cy="60" r="13" fill="#FFFFFF" stroke="#14B8A6" stroke-width="2" />
      <path d="M123 60H133M129 56L133 60L129 64" stroke="#0B3D3B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />

      <rect x="52" y="48" width="58" height="108" rx="14" fill="#0B3D3B" />
      <rect x="56" y="52" width="50" height="100" rx="10" fill="#FFFFFF" />
      <rect x="72" y="55" width="18" height="4" rx="2" fill="#0B3D3B" />
      <rect x="63" y="68" width="36" height="34" rx="8" fill="#CCFBF1" />
      <circle cx="81" cy="85" r="9" fill="#14B8A6" />
      <path d="M81 80V90M77 84L81 80L85 84" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
      <rect x="63" y="110" width="36" height="7" rx="3.5" fill="#E0ECEB" />
      <rect x="63" y="124" width="36" height="16" rx="8" fill="#115E59" />
    </svg>
  `;
}

export function renderWelcome(snap: AppSnapshot): string {
  const address = `${snap.localIp}:${snap.config.port}`;
  return `
    <div class="welcome-screen" data-testid="welcome-screen">
      <header class="welcome-topbar">
        <div class="brand-lockup">
          <span class="brand-mark">${iconSvg('wifi', 20)}</span>
          <span class="brand-name">Pindahin</span>
        </div>
        <span style="font-size:13px;font-weight:700;color:var(--teal-primary);">WiFi Lokal · Tanpa Login</span>
      </header>

      <main class="welcome-center">
        ${renderWelcomeIllustration()}
        <div class="welcome-kicker">Transfer iPhone ↔ PC Windows</div>
        <h1 class="welcome-title">Selamat datang di Pindahin</h1>
        <p class="welcome-desc">
          Pindahkan foto, video, dan dokumen antara iPhone dan PC lewat WiFi rumah Anda. Tanpa install aplikasi di iPhone, tanpa browser di HP — cukup scan QR lewat iOS Shortcuts.
        </p>

        <div class="welcome-actions">
          <button type="button" class="btn btn-primary" data-action="welcome-tutorial" data-testid="welcome-tutorial-btn">
            ${iconSvg('sparkles', 17)}
            <span>Mulai Setup iPhone</span>
          </button>
          <button type="button" class="btn btn-ghost" data-action="welcome-beranda" data-testid="welcome-beranda-btn">
            <span>Langsung ke Beranda</span>
          </button>
        </div>
      </main>

      <footer class="welcome-footer">
        <span>Hanya app Shortcuts bawaan iOS</span>
        <span aria-hidden="true">·</span>
        <span class="tabular-nums">Siap di ${escapeHtml(address)}</span>
        <span aria-hidden="true">·</span>
        <span>Scan QR tanpa PIN</span>
      </footer>
    </div>
  `;
}

export function renderBeranda(snap: AppSnapshot, ui: UiState): string {
  const address = `${snap.localIp}:${snap.config.port}`;
  const baseUrl = buildServerBaseUrl(snap.localIp, snap.config.port);
  const latestFive = snap.history.slice(0, 5);
  const newestKeluar = snap.keluarFiles[0] ?? null;

  return `
    <header class="page-header">
      <div>
        <h1 class="page-title">Beranda</h1>
        <p class="page-subtitle">Ringkasan koneksi WiFi, kode QR, dan kantong file PC Anda</p>
      </div>
      <div class="jago-search-wrap">
        ${iconSvg('search', 16)}
        <label for="beranda-search" style="position:absolute;width:1px;height:1px;overflow:hidden;">Cari riwayat file</label>
        <input
          id="beranda-search"
          type="search"
          class="jago-search-input"
          placeholder="Cari file di riwayat..."
          value="${escapeHtml(ui.riwayatQuery)}"
        />
      </div>
    </header>

    ${
      snap.serverError || ui.uiError
        ? `<div class="banner-error" role="alert">
            <span>${escapeHtml(ui.uiError || snap.serverError || '')}</span>
            <button type="button" class="btn btn-ghost" data-action="dismiss-error">Tutup</button>
          </div>`
        : ''
    }

    <div class="beranda-grid">
      <div class="beranda-col">
        <section class="connection-card" data-anim-stagger style="--stagger:0;" aria-label="Status koneksi server Pindahin">
          <div class="conn-top">
            <div>
              <div class="conn-status-line ${snap.serverRunning ? '' : 'is-stopped'}">
                <span class="status-dot-wrap" aria-hidden="true">
                  ${snap.serverRunning ? '<span class="status-dot-pulse" data-loop-anim="true"></span>' : ''}
                  <span class="status-dot-core ${snap.serverRunning ? '' : 'is-stopped'}"></span>
                </span>
                <span>${snap.serverRunning ? 'Server Aktif · Siap Scan QR' : 'Server Berhenti'}</span>
              </div>
              <div class="conn-address-row">
                <p class="conn-address tabular-nums" data-testid="beranda-address">${escapeHtml(address)}</p>
                <button
                  type="button"
                  class="soft-icon-btn"
                  data-action="copy-text"
                  data-copy="${escapeHtml(baseUrl)}"
                  aria-label="Salin alamat URL server"
                >
                  ${iconSvg('copy', 15)}
                </button>
              </div>
            </div>

            <button
              type="button"
              class="btn ${snap.serverRunning ? 'btn-soft' : 'btn-primary'}"
              data-action="toggle-server"
              data-testid="hero-server-toggle"
            >
              ${iconSvg(snap.serverRunning ? 'stop' : 'play', 15)}
              <span>${snap.serverRunning ? 'Stop' : 'Mulai'}</span>
            </button>
          </div>

          <div class="qr-strip">
            <div class="qr-plate" data-testid="beranda-qr">
              ${renderQrSvg(baseUrl, {
                sizePx: 80,
                marginModules: 1,
                ariaLabel: `QR Code alamat server ${baseUrl}`,
              })}
            </div>
            <div class="qr-strip-info">
              <div class="qr-strip-title">Scan QR dari iPhone</div>
              <div class="qr-strip-url tabular-nums">${escapeHtml(baseUrl)}</div>
              <div class="qr-strip-actions">
                <button
                  type="button"
                  class="btn btn-soft"
                  style="min-height:32px;padding:5px 11px;font-size:12px;"
                  data-action="open-qr-modal"
                  data-testid="open-qr-modal"
                >
                  ${iconSvg('maximize', 13)}
                  <span>Perbesar QR</span>
                </button>
                <button
                  type="button"
                  class="btn btn-ghost"
                  style="min-height:32px;padding:5px 11px;font-size:12px;"
                  data-action="copy-text"
                  data-copy="${escapeHtml(baseUrl)}"
                >
                  ${iconSvg('copy', 13)}
                  <span>Salin URL</span>
                </button>
              </div>
            </div>
          </div>

          <div style="font-size:12px;color:var(--text-muted);">
            Tanpa ketik PIN — arahkan kamera iPhone saat menjalankan shortcut <strong>Kirim ke PC</strong> atau <strong>Ambil dari PC</strong>.
          </div>
        </section>

        <section data-anim-stagger style="--stagger:1;" aria-label="Aksi cepat">
          <div class="circle-actions-grid">
            <button type="button" class="circle-action-item is-primary" data-action="pick-keluar-file" data-testid="qa-kirim-iphone">
              <span class="circle-badge">${iconSvg('send', 20)}</span>
              <span class="circle-label">Kirim ke iPhone</span>
            </button>
            <button type="button" class="circle-action-item" data-action="open-folder-masuk" data-testid="qa-folder-masuk">
              <span class="circle-badge">${iconSvg('folderIn', 20)}</span>
              <span class="circle-label">Folder Masuk</span>
            </button>
            <button type="button" class="circle-action-item" data-action="open-folder-keluar" data-testid="qa-folder-keluar">
              <span class="circle-badge">${iconSvg('folderOut', 20)}</span>
              <span class="circle-label">Folder Keluar</span>
            </button>
            <button type="button" class="circle-action-item" data-action="goto-tutorial" data-testid="qa-tutorial">
              <span class="circle-badge">${iconSvg('book', 20)}</span>
              <span class="circle-label">Tutorial</span>
            </button>
          </div>
        </section>

        <section data-anim-stagger style="--stagger:2;" aria-label="Siapkan file ke iPhone">
          <div class="section-row-head">
            <h2 class="section-row-title">Kirim ke iPhone</h2>
            <button type="button" class="link-action" data-action="open-folder-keluar">Lihat Folder Keluar</button>
          </div>
          <div
            class="plan-drop-card ${ui.dragOver ? 'is-dragover' : ''}"
            id="keluar-dropzone"
          >
            <div style="display:flex;align-items:center;gap:12px;min-width:0;">
              <span class="plus-circle">${iconSvg('plus', 20)}</span>
              <div style="min-width:0;">
                <div style="font-family:var(--font-display);font-size:15px;font-weight:800;color:var(--teal-deep);">
                  ${newestKeluar ? `Siap diambil: ${escapeHtml(newestKeluar.name)}` : 'Siapkan file untuk iPhone'}
                </div>
                <div style="font-size:12px;color:var(--text-muted);">
                  ${
                    newestKeluar
                      ? `Ukuran ${formatBytes(newestKeluar.sizeBytes)} · Tarik file baru ke sini kapan saja`
                      : 'Tarik & lepas file di sini atau pilih file untuk ditaruh di folder Keluar'
                  }
                </div>
              </div>
            </div>
            <button type="button" class="btn btn-soft" data-action="pick-keluar-file" style="min-height:36px;padding:7px 14px;font-size:13px;">
              Pilih File
            </button>
          </div>
        </section>
      </div>

      <div class="beranda-col">
        <section data-anim-stagger style="--stagger:1;" aria-label="Kantong File">
          <div class="section-row-head">
            <h2 class="section-row-title">Kantong File</h2>
            <button type="button" class="link-action" data-action="open-folder-masuk">Buka Folder Masuk</button>
          </div>
          <div class="jago-pockets-grid">
            ${snap.pockets
              .map(
                (p) => `
              <button
                type="button"
                class="jago-tile"
                data-action="filter-pocket"
                data-category="${p.category}"
                data-testid="pocket-${p.category}"
              >
                <span class="tile-icon-box ${categoryToneClass(p.category)}">${iconSvg(categoryIcon(p.category), 19)}</span>
                <div>
                  <div class="tile-title">${p.category}</div>
                  <div class="tile-sub tabular-nums">
                    <span data-pocket-count="${p.category}">${p.count} file</span> · <span>${formatBytes(p.totalBytes)}</span>
                  </div>
                </div>
              </button>
            `
              )
              .join('')}
          </div>
        </section>

        <section data-anim-stagger style="--stagger:3;" aria-label="5 transfer terakhir">
          <div class="section-row-head">
            <h2 class="section-row-title">5 Transfer Terakhir</h2>
            <button type="button" class="link-action" data-action="goto-riwayat">Lihat Semua</button>
          </div>
          <div style="border-top:1px solid var(--border-hairline);">
            ${
              ui.loading
                ? renderSkeletonRows(3)
                : latestFive.length === 0
                  ? `<div class="empty-state">
                      <span style="color:var(--teal-accent);display:inline-flex;">${iconSvg('history', 24)}</span>
                      <div style="font-family:var(--font-display);font-size:14px;font-weight:800;color:var(--teal-deep);">Belum ada aktivitas transfer</div>
                      <div style="font-size:12px;">Kirim foto dari iPhone atau pilih file ke folder Keluar.</div>
                    </div>`
                  : `<div class="transfer-list">${latestFive.map((item) => renderTransferRow(item, ui)).join('')}</div>`
            }
          </div>
        </section>
      </div>
    </div>
  `;
}

export function renderVirtualizedRiwayatContent(
  filtered: TransferRecord[],
  scrollTop: number,
  ui: UiState
): string {
  const grouped = groupTransfersByDate(filtered);
  const flat = flattenGroupedForVirtualList(grouped, 38, 68);
  const slice = computeVirtualSlice(flat, scrollTop, 520, 6);

  const itemsHtml = slice.entries
    .map(({ entry, offsetTop }) => {
      if (entry.kind === 'header') {
        return `<div class="riwayat-virtual-item" style="transform:translate3d(0,${offsetTop}px,0);height:${entry.height}px;display:flex;align-items:flex-end;padding-bottom:6px;"><h2 class="date-group-heading" style="margin:0;">${escapeHtml(entry.label)}</h2></div>`;
      }
      return `<div class="riwayat-virtual-item" style="transform:translate3d(0,${offsetTop}px,0);height:${entry.height}px;">${renderTransferRow(entry.item, ui)}</div>`;
    })
    .join('');

  return `<div class="riwayat-virtual-spacer" style="height:${flat.totalHeight}px;">${itemsHtml}</div>`;
}

export function renderRiwayat(snap: AppSnapshot, ui: UiState): string {
  const filtered = filterTransfers(snap.history, {
    query: ui.riwayatQuery,
    direction: ui.riwayatDirection,
    category: ui.riwayatCategory,
  });

  const dirOptions: Array<{ value: 'all' | TransferDirection; label: string }> = [
    { value: 'all', label: 'Semua' },
    { value: 'Masuk', label: 'Masuk' },
    { value: 'Keluar', label: 'Keluar' },
  ];

  const catOptions: Array<{ value: 'all' | FileCategory; label: string }> = [
    { value: 'all', label: 'Semua Tipe' },
    { value: 'Foto', label: 'Foto' },
    { value: 'Video', label: 'Video' },
    { value: 'Dokumen', label: 'Dokumen' },
    { value: 'Lainnya', label: 'Lainnya' },
  ];

  let listMarkup = '';
  if (ui.loading) {
    listMarkup = renderSkeletonRows(5);
  } else if (filtered.length === 0) {
    listMarkup = `
      <div class="empty-state" style="border-top:1px solid var(--border-hairline);margin-top:8px;">
        <span style="color:var(--teal-accent);display:inline-flex;">${iconSvg('history', 26)}</span>
        <div style="font-family:var(--font-display);font-size:15px;font-weight:800;color:var(--teal-deep);">Belum ada catatan transfer</div>
        <div style="font-size:13px;">Catatan mutasi masuk dan keluar akan tampil otomatis di sini.</div>
      </div>
    `;
  } else if (filtered.length > 200) {
    listMarkup = `
      <div class="riwayat-virtual-viewport" id="riwayat-virtual-scroll" data-testid="riwayat-virtual-list">
        ${renderVirtualizedRiwayatContent(filtered, ui.riwayatScrollTop, ui)}
      </div>
    `;
  } else {
    const grouped = groupTransfersByDate(filtered);
    listMarkup = grouped
      .map(
        (group) => `
      <h2 class="date-group-heading">${escapeHtml(group.label)}</h2>
      <div style="border-top:1px solid var(--border-hairline);">
        <div class="transfer-list">
          ${group.items.map((item) => renderTransferRow(item, ui)).join('')}
        </div>
      </div>
    `
      )
      .join('');
  }

  return `
    <header class="page-header">
      <div>
        <h1 class="page-title">Riwayat Transfer</h1>
        <p class="page-subtitle">Catatan mutasi file masuk dan keluar PC secara berurutan</p>
      </div>
    </header>

    <div class="filter-toolbar">
      <div class="jago-search-wrap">
        ${iconSvg('search', 16)}
        <label for="riwayat-search" style="position:absolute;width:1px;height:1px;overflow:hidden;">Cari nama file</label>
        <input
          id="riwayat-search"
          type="search"
          class="jago-search-input"
          placeholder="Cari nama file..."
          value="${escapeHtml(ui.riwayatQuery)}"
        />
      </div>

      <div class="segmented-group" role="group" aria-label="Filter arah transfer">
        ${dirOptions
          .map(
            (opt) => `
          <button type="button" class="seg-btn ${ui.riwayatDirection === opt.value ? 'is-active' : ''}" data-action="set-riwayat-dir" data-value="${opt.value}">
            ${opt.label}
          </button>`
          )
          .join('')}
      </div>

      <div class="segmented-group" role="group" aria-label="Filter tipe file">
        ${catOptions
          .map(
            (opt) => `
          <button type="button" class="seg-btn ${ui.riwayatCategory === opt.value ? 'is-active' : ''}" data-action="set-riwayat-cat" data-value="${opt.value}">
            ${opt.label}
          </button>`
          )
          .join('')}
      </div>
    </div>

    ${listMarkup}
  `;
}

export function renderTutorial(snap: AppSnapshot, ui: UiState): string {
  const step = ui.tutorialStep;
  const ip = snap.localIp;
  const port = snap.config.port;
  const baseUrl = buildServerBaseUrl(ip, port);
  const uploadUrl = `${baseUrl}/upload`;
  const downloadUrl = `${baseUrl}/download`;
  const step4Done = ui.step4CompletedFilename !== null;

  const stepsMeta = [
    {
      title: '1. Persiapan Koneksi WiFi & Kode QR PC',
      body: `
        <p>Pastikan iPhone dan PC Windows Anda terhubung ke <strong>nama WiFi (SSID) yang sama</strong>. Pindahin bekerja langsung lewat WiFi lokal dengan Scan QR — tanpa install aplikasi di iPhone dan tanpa PIN.</p>
        <ol class="tutorial-steps-list">
          <li>Di iPhone, buka <span class="ios-token">Settings</span> &gt; <span class="ios-token">Wi-Fi</span> dan sambungkan ke WiFi yang sama dengan PC ini.</li>
          <li>Pastikan status server di bawah ini bertuliskan <strong>Aktif</strong>.</li>
          <li>Di Windows, pastikan profil jaringan WiFi disetel ke <strong>Private</strong> dan port <strong class="tabular-nums">${port}</strong> diizinkan pada menu Pengaturan.</li>
        </ol>
        <div class="live-wait-box">
          <div class="qr-plate" style="padding:6px;">
            ${renderQrSvg(baseUrl, { sizePx: 74, marginModules: 1, ariaLabel: `QR koneksi ${baseUrl}` })}
          </div>
          <div class="live-wait-copy">
            <div style="font-family:var(--font-display);font-weight:800;font-size:14px;">Status Server: ${snap.serverRunning ? 'Aktif' : 'Berhenti'}</div>
            <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">QR berisi alamat:</div>
            <div style="font-size:13px;font-weight:700;color:var(--teal-primary);" class="tabular-nums">${escapeHtml(baseUrl)}</div>
          </div>
          <button type="button" class="btn ${snap.serverRunning ? 'btn-soft' : 'btn-primary'}" data-action="toggle-server">
            ${iconSvg(snap.serverRunning ? 'check' : 'play', 16)}
            <span>${snap.serverRunning ? 'Server Aktif' : 'Mulai Server'}</span>
          </button>
        </div>
      `,
    },
    {
      title: '2. Buat Shortcut "Kirim ke PC" dengan Scan QR',
      body: `
        <p>Buka aplikasi bawaan Apple <span class="ios-token">Shortcuts</span> di iPhone Anda:</p>
        <ol class="tutorial-steps-list">
          <li>Ketuk tombol <span class="ios-token">+</span> di pojok kanan atas, pilih <span class="ios-token">Rename</span>, lalu beri nama <strong>Kirim ke PC</strong>.</li>
          <li>Ketuk ikon info <span class="ios-token">(i)</span> di bawah layar, nyalakan <span class="ios-token">Show in Share Sheet</span>, lalu ketuk <span class="ios-token">Done</span>.</li>
          <li>Ketuk <span class="ios-token">Add Action</span>, cari <strong>Scan QR</strong>, lalu pilih <span class="ios-token">Scan QR or Barcode</span> (ini membaca alamat server PC secara instan tanpa ketik IP).</li>
          <li>Ketuk <span class="ios-token">Add Action</span> lagi, cari <strong>Repeat</strong>, lalu pilih <span class="ios-token">Repeat with Each</span>. Pastikan input-nya adalah <span class="ios-token">Shortcut Input</span> (ketuk variabelnya lalu pilih <em>Shortcut Input</em> jika berubah).</li>
        </ol>
        <div class="tutorial-tip-box">
          <strong>Keuntungan pakai Scan QR:</strong> Jika suatu saat IP WiFi PC berubah, Anda tidak perlu mengedit shortcut sama sekali — cukup scan QR terbaru di layar PC!
        </div>
      `,
    },
    {
      title: '3. Hubungkan Hasil Scan QR ke Form Upload',
      body: `
        <p>Tambahkan aksi kirim di <strong>dalam</strong> blok perulangan (di antara <span class="ios-token">Repeat with Each</span> dan <span class="ios-token">End Repeat</span>):</p>
        <ol class="tutorial-steps-list">
          <li>Ketuk <span class="ios-token">Add Action</span>, cari <span class="ios-token">Get Contents of URL</span>, lalu seret ke atas <span class="ios-token">End Repeat</span>.</li>
          <li>Pada kolom <span class="ios-token">URL</span>, ketuk tombol variabel, pilih <span class="ios-token">QR/Bar Code</span> (hasil scan), lalu langsung ketik <code>/upload</code> tepat di belakangnya tanpa spasi sehingga menjadi <strong>[QR/Bar Code]/upload</strong>.</li>
          <li>Ketuk panah <span class="ios-token">&gt;</span> di samping URL, ubah <span class="ios-token">Method</span> menjadi <span class="ios-token">POST</span>. (Tidak perlu mengisi Headers/PIN!)</li>
          <li>Ubah <span class="ios-token">Request Body</span> menjadi <span class="ios-token">Form</span>, ketuk <span class="ios-token">Add new field</span>, pilih tipe <span class="ios-token">File</span> (bukan Text), ketik <strong>Key</strong> = <code>file</code>, lalu isi kolom File dengan <span class="ios-token">Repeat Item</span>.</li>
        </ol>
        <div class="copy-kv">
          <div>
            <div style="font-size:12px;color:var(--text-muted);">Atau salin URL manual jika tidak ingin scan</div>
            <div class="copy-kv-code tabular-nums">${escapeHtml(uploadUrl)}</div>
          </div>
          <button type="button" class="btn btn-soft" data-action="copy-text" data-copy="${escapeHtml(uploadUrl)}">Salin</button>
        </div>
      `,
    },
    {
      title: '4. Scan QR & Tes Kirim Foto Pertama',
      body: `
        <p>Saatnya mencoba mengirim 1 foto dari iPhone dengan memindai QR Code di bawah ini:</p>
        <div class="tutorial-qr-spotlight">
          <div class="qr-plate" data-testid="tutorial-step4-qr">
            ${renderQrSvg(baseUrl, { sizePx: 112, marginModules: 2, ariaLabel: `Scan QR Step 4 ${baseUrl}` })}
          </div>
          <ol class="tutorial-steps-list" style="margin-top:0;">
            <li>Buka aplikasi <span class="ios-token">Photos</span> di iPhone, pilih 1 foto.</li>
            <li>Ketuk <span class="ios-token">Share</span> &rarr; pilih <strong>Kirim ke PC</strong>.</li>
            <li>Kamera shortcut akan terbuka — arahkan ke QR Code di samping kiri ini, lalu ketuk <span class="ios-token">Always Allow</span>.</li>
            <li>Tunggu 1–2 detik hingga kotak di bawah menjadi <strong>Berhasil!</strong>.</li>
          </ol>
        </div>
        <div class="live-wait-box ${step4Done ? 'is-success' : ''}" data-testid="tutorial-step4-status">
          ${
            !step4Done
              ? `<div class="wait-ring-indicator" aria-hidden="true">
                  <span class="wait-ring-outer" data-loop-anim="true"></span>
                  <span class="wait-ring-core"></span>
                </div>`
              : renderCheckDrawSvg()
          }
          <div class="live-wait-copy">
            <div style="font-family:var(--font-display);font-weight:800;font-size:15px;">
              ${step4Done ? 'Berhasil!' : 'Menunggu file...'}
            </div>
            <div style="font-size:13px;color:var(--text-muted);">
              ${
                step4Done
                  ? `File "${escapeHtml(ui.step4CompletedFilename ?? '')}" telah diterima dan tersimpan di folder Masuk.`
                  : 'Menunggu hasil scan QR & upload dari iPhone, atau klik Tes Kirim Lokal untuk simulasi.'
              }
            </div>
          </div>
          ${
            !step4Done
              ? `<button type="button" class="btn btn-soft" data-action="simulate-step4-upload" data-testid="tutorial-sim-upload">Tes Kirim Lokal</button>`
              : ''
          }
        </div>
      `,
    },
    {
      title: '5. Buat Shortcut Kedua "Ambil dari PC"',
      body: `
        <p>Untuk mengambil file dari PC ke iPhone lewat Scan QR, buat shortcut kedua bernama <strong>Ambil dari PC</strong>:</p>
        <ol class="tutorial-steps-list">
          <li>Ketuk <span class="ios-token">+</span> di <span class="ios-token">Shortcuts</span>, beri nama <strong>Ambil dari PC</strong>.</li>
          <li>Tambahkan <span class="ios-token">Scan QR or Barcode</span>.</li>
          <li>Tambahkan <span class="ios-token">Get Contents of URL</span>, isi <span class="ios-token">URL</span> dengan variabel <span class="ios-token">QR/Bar Code</span> lalu ketik <code>/download</code> di belakangnya (<strong>[QR/Bar Code]/download</strong>). Biarkan Method tetap <span class="ios-token">GET</span> dan tanpa Headers/PIN.</li>
          <li>Tambahkan action <span class="ios-token">Save File</span> di bawahnya, lalu pastikan <span class="ios-token">Ask Where to Save</span> menyala.</li>
        </ol>
        <div class="copy-kv">
          <div>
            <div style="font-size:12px;color:var(--text-muted);">URL Download manual (opsional)</div>
            <div class="copy-kv-code tabular-nums">${escapeHtml(downloadUrl)}</div>
          </div>
          <button type="button" class="btn btn-soft" data-action="copy-text" data-copy="${escapeHtml(downloadUrl)}">Salin</button>
        </div>
      `,
    },
    {
      title: '6. Tes Ambil File dari PC ke iPhone',
      body: `
        <p>Endpoint unduhan selalu mengirim <strong>1 file paling baru</strong> yang berada di folder <strong>Keluar</strong> PC.</p>
        <ol class="tutorial-steps-list">
          <li>Tambahkan 1 file contoh ke folder Keluar lewat tombol <strong>Taruh File ke Keluar</strong> di bawah.</li>
          <li>Di iPhone, ketuk shortcut <strong>Ambil dari PC</strong> lalu arahkan kamera ke QR Code di Beranda PC.</li>
          <li>Saat jendela simpan iOS muncul, pilih lokasi tujuan (misal <span class="ios-token">Downloads</span> di <span class="ios-token">On My iPhone</span>) lalu ketuk <span class="ios-token">Save</span>.</li>
        </ol>
        <div class="live-wait-box">
          <div class="live-wait-copy">
            <div style="font-family:var(--font-display);font-weight:800;font-size:14px;">Isi Folder Keluar: ${snap.keluarFiles.length} file</div>
            <div style="font-size:13px;color:var(--text-muted);">
              ${
                snap.keluarFiles[0]
                  ? `Siap diambil iPhone: ${escapeHtml(snap.keluarFiles[0].name)} (${formatBytes(snap.keluarFiles[0].sizeBytes)})`
                  : 'Folder Keluar masih kosong. Tambahkan file untuk dicoba.'
              }
            </div>
          </div>
          <button type="button" class="btn btn-soft" data-action="pick-keluar-file">Taruh File ke Keluar</button>
        </div>
      `,
    },
    {
      title: '7. Pasang ke Home Screen & Solusi Kendala',
      body: `
        <p>Agar shortcut <strong>Ambil dari PC</strong> praktis dijalankan 1 ketuk, buka shortcut tersebut &rarr; ketuk ikon <span class="ios-token">(i)</span> &rarr; pilih <span class="ios-token">Add to Home Screen</span>.</p>
        <div class="troubleshoot-list">
          <div class="troubleshoot-item">
            <div class="troubleshoot-q">1. Koneksi Timeout / Tidak Bisa Terhubung</div>
            <div class="troubleshoot-a">Pastikan server PC statusnya Aktif, iPhone &amp; PC memakai WiFi sama, dan Windows Firewall sudah membuka port ${port} untuk profil Private.</div>
          </div>
          <div class="troubleshoot-item">
            <div class="troubleshoot-q">2. QR Code Sulit Terbaca Kamera iPhone</div>
            <div class="troubleshoot-a">Klik tombol <strong>Perbesar QR</strong> di kartu koneksi Beranda untuk menampilkan QR ukuran besar dengan kontras tinggi.</div>
          </div>
          <div class="troubleshoot-item">
            <div class="troubleshoot-q">3. Alamat IP PC Berubah Setelah Router Restart</div>
            <div class="troubleshoot-a">Cukup scan ulang QR terbaru di Beranda Pindahin saat menjalankan shortcut — Anda tidak perlu mengubah isi shortcut.</div>
          </div>
          <div class="troubleshoot-item">
            <div class="troubleshoot-q">4. Izin Kamera &amp; Jaringan Lokal di iOS</div>
            <div class="troubleshoot-a">Buka iPhone <span class="ios-token">Settings</span> &gt; <span class="ios-token">Privacy &amp; Security</span>, nyalakan izin <span class="ios-token">Local Network</span> dan <span class="ios-token">Camera</span> untuk aplikasi <span class="ios-token">Shortcuts</span>.</div>
          </div>
          <div class="troubleshoot-item">
            <div class="troubleshoot-q">5. Upload File Kosong atau Gagal di Step 3</div>
            <div class="troubleshoot-a">Pastikan di antara <code>[QR/Bar Code]</code> dan <code>/upload</code> tidak ada spasi, tipe Form adalah <span class="ios-token">File</span>, key bernilai <code>file</code>, dan isinya <span class="ios-token">Repeat Item</span>.</div>
          </div>
        </div>
      `,
    },
  ];

  const currentMeta = stepsMeta[step - 1] ?? stepsMeta[0];
  const pips = Array.from({ length: 7 }, (_, idx) => {
    const n = idx + 1;
    const cls = n < step ? 'is-done' : n === step ? 'is-current' : '';
    return `<div class="step-pip ${cls}"></div>`;
  }).join('');

  return `
    <header class="page-header">
      <div>
        <h1 class="page-title">Tutorial Pemasangan iPhone</h1>
        <p class="page-subtitle">Langkah ${step} dari 7 · Panduan pairing QR dengan iOS Shortcuts</p>
      </div>
      <button type="button" class="btn btn-ghost" data-action="finish-tutorial">Lewati ke Beranda</button>
    </header>

    <div class="step-progress-row" aria-label="Progres langkah ${step} dari 7">
      ${pips}
    </div>

    <div class="tutorial-layout">
      <section class="card" aria-label="${escapeHtml(currentMeta.title)}">
        <h2 style="margin:0 0 12px;font-size:20px;font-weight:800;color:var(--teal-deep);">${escapeHtml(currentMeta.title)}</h2>
        ${currentMeta.body}

        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:24px;padding-top:18px;border-top:1px solid var(--border-hairline);">
          <button type="button" class="btn btn-ghost" data-action="tutorial-prev" ${step <= 1 ? 'disabled style="opacity:0.45;cursor:not-allowed;"' : ''}>
            Sebelumnya
          </button>
          ${
            step < 7
              ? `<button type="button" class="btn btn-primary" data-action="tutorial-next" data-testid="tutorial-next-btn">Lanjut ke Langkah ${step + 1}</button>`
              : `<button type="button" class="btn btn-primary" data-action="finish-tutorial" data-testid="tutorial-finish-btn">Selesai &amp; Buka Beranda</button>`
          }
        </div>
      </section>

      <aside class="card" style="padding:20px;" aria-label="Pratinjau layar iPhone">
        ${renderIphoneMockup(step, ip, port, step4Done, ui.step4CompletedFilename ?? undefined)}
      </aside>
    </div>
  `;
}

export function renderPengaturan(snap: AppSnapshot, ui: UiState): string {
  const baseUrl = buildServerBaseUrl(snap.localIp, snap.config.port);
  const uploadUrl = `${baseUrl}/upload`;
  const downloadUrl = `${baseUrl}/download`;

  return `
    <header class="page-header">
      <div>
        <h1 class="page-title">Pengaturan</h1>
        <p class="page-subtitle">Atur port jaringan, lokasi folder, dan Windows Firewall</p>
      </div>
    </header>

    ${
      ui.uiError
        ? `<div class="banner-error" role="alert">
            <span>${escapeHtml(ui.uiError)}</span>
            <button type="button" class="btn btn-ghost" data-action="dismiss-error">Tutup</button>
          </div>`
        : ''
    }

    ${
      snap.connectionChanged
        ? `<div class="banner-warn" role="status" data-testid="shortcut-update-banner">
            <div style="display:flex;align-items:center;gap:14px;flex:1;min-width:260px;">
              <div class="qr-plate" style="padding:6px;">
                ${renderQrSvg(baseUrl, { sizePx: 72, marginModules: 1, ariaLabel: `QR baru ${baseUrl}` })}
              </div>
              <div>
                <div style="display:flex;align-items:center;gap:8px;font-family:var(--font-display);font-weight:800;font-size:15px;">
                  ${iconSvg('alert', 18)}
                  <span>IP atau port berubah — QR sudah diperbarui</span>
                </div>
                <p style="margin:6px 0 8px;font-size:13px;">
                  Jika memakai Scan QR, cukup scan QR baru di Beranda. Jika memakai URL manual di shortcut iPhone, perbarui ke nilai berikut:
                </p>
                <div style="font-size:13px;display:flex;flex-direction:column;gap:4px;" class="tabular-nums">
                  <div><strong>Upload URL:</strong> ${escapeHtml(uploadUrl)}</div>
                  <div><strong>Download URL:</strong> ${escapeHtml(downloadUrl)}</div>
                </div>
              </div>
            </div>
            <button type="button" class="btn btn-soft" data-action="ack-baseline">Sudah Diperbarui</button>
          </div>`
        : ''
    }

    <div class="settings-grid">
      <section class="card" data-anim-stagger style="--stagger:0;">
        <h2 style="margin:0 0 16px;font-size:18px;font-weight:800;">Server Jaringan &amp; Pairing QR</h2>
        <form id="settings-port-form">
          <div class="form-field">
            <label for="setting-port" class="form-label">Port Server Lokal (1024–65535)</label>
            <input id="setting-port" type="number" min="1024" max="65535" class="input-rect tabular-nums" value="${escapeHtml(ui.portDraft)}" />
          </div>
          <button type="submit" class="btn btn-primary" data-testid="save-port-btn">Simpan Port</button>
        </form>

        <div style="margin-top:22px;padding-top:18px;border-top:1px solid var(--border-hairline);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <div style="font-size:13px;font-weight:600;color:var(--text-muted);">Alamat Pairing QR Aktif</div>
            <div style="font-family:var(--font-display);font-size:17px;font-weight:800;" class="tabular-nums" data-testid="settings-qr-url">${escapeHtml(baseUrl)}</div>
          </div>
          <button type="button" class="btn btn-soft" data-action="open-qr-modal" data-testid="settings-open-qr">
            ${iconSvg('qrCode', 16)}
            <span>Tampilkan QR Besar</span>
          </button>
        </div>
      </section>

      <section class="card" data-anim-stagger style="--stagger:1;">
        <h2 style="margin:0 0 16px;font-size:18px;font-weight:800;">Lokasi Folder &amp; Windows Firewall</h2>
        <form id="settings-folders-form">
          <div class="form-field">
            <label for="setting-masuk" class="form-label">Folder Masuk (Dari iPhone ke PC)</label>
            <input id="setting-masuk" type="text" class="input-rect" value="${escapeHtml(ui.masukDraft)}" />
          </div>
          <div class="form-field">
            <label for="setting-keluar" class="form-label">Folder Keluar (Dari PC ke iPhone)</label>
            <input id="setting-keluar" type="text" class="input-rect" value="${escapeHtml(ui.keluarDraft)}" />
          </div>
          <button type="submit" class="btn btn-primary">Simpan Lokasi Folder</button>
        </form>

        <div style="margin-top:22px;padding-top:18px;border-top:1px solid var(--border-hairline);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <div style="font-family:var(--font-display);font-size:14px;font-weight:800;">Windows Firewall (Profil Private)</div>
            <div style="font-size:13px;color:var(--text-muted);">
              ${
                snap.config.firewallConfigured
                  ? `Aturan aktif untuk port ${snap.config.firewallPort ?? snap.config.port} (profil Private).`
                  : `Izinkan port ${snap.config.port} hanya pada jaringan Private.`
              }
            </div>
          </div>
          <button type="button" class="btn btn-soft" data-action="open-firewall-modal" data-testid="open-firewall-modal">
            ${iconSvg('shield', 16)}
            <span>Atur Firewall</span>
          </button>
        </div>
      </section>
    </div>
  `;
}

function renderFolderDrawer(snap: AppSnapshot, ui: UiState): string {
  if (!ui.folderDrawer) return '';
  const isMasuk = ui.folderDrawer === 'masuk';
  const files: FileEntry[] = isMasuk ? snap.masukFiles : snap.keluarFiles;
  const dirPath = isMasuk ? snap.config.masukDir : snap.config.keluarDir;

  return `
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-label="Isi Folder ${isMasuk ? 'Masuk' : 'Keluar'}">
      <div class="modal-card drawer-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
          <div>
            <h2 style="margin:0;font-size:18px;font-weight:800;">Folder ${isMasuk ? 'Masuk' : 'Keluar'}</h2>
            <div style="font-size:12px;color:var(--text-muted);word-break:break-all;margin-top:2px;">${escapeHtml(dirPath)}</div>
          </div>
          <button type="button" class="btn-icon btn-ghost" data-action="close-modal" aria-label="Tutup jendela folder">
            ${iconSvg('x', 18)}
          </button>
        </div>

        <div class="drawer-body">
          ${
            files.length === 0
              ? `<div class="empty-state">Folder ini masih kosong.</div>`
              : files
                  .map(
                    (f, idx) => `
                  <div class="transfer-row">
                    <div class="transfer-icon">${iconSvg(categoryIcon(f.category), 18)}</div>
                    <div class="transfer-main">
                      <div class="transfer-name">${escapeHtml(f.name)}</div>
                      <div class="transfer-meta">
                        <span class="tabular-nums">${formatBytes(f.sizeBytes)}</span>
                        ${!isMasuk && idx === 0 ? `<span aria-hidden="true">·</span><span style="color:var(--teal-primary);font-weight:700;">File terbaru (diambil GET /download)</span>` : ''}
                      </div>
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;">
                      <a href="/api/folders/${ui.folderDrawer}/file/${encodeURIComponent(f.name)}" class="btn btn-soft" style="min-height:34px;padding:6px 12px;font-size:12px;">Unduh</a>
                      <button type="button" class="btn-icon btn-danger-soft" data-action="delete-folder-file" data-folder="${ui.folderDrawer}" data-filename="${escapeHtml(f.name)}" aria-label="Hapus ${escapeHtml(f.name)}">
                        ${iconSvg('trash', 15)}
                      </button>
                    </div>
                  </div>
                `
                  )
                  .join('')
          }
        </div>
      </div>
    </div>
  `;
}

function renderFirewallModal(snap: AppSnapshot, ui: UiState): string {
  if (!ui.firewallModalOpen) return '';
  const port = snap.config.port;
  const previewCmd = `netsh advfirewall firewall add rule name="Pindahin Port ${port}" dir=in action=allow protocol=TCP localport=${port} profile=private`;

  return `
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-label="Konfirmasi Aturan Windows Firewall">
      <div class="modal-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
          <h2 style="margin:0;font-size:18px;font-weight:800;">Izinkan Port di Windows Firewall?</h2>
          <button type="button" class="btn-icon btn-ghost" data-action="close-modal" aria-label="Tutup dialog firewall">
            ${iconSvg('x', 18)}
          </button>
        </div>
        <p style="font-size:14px;color:var(--text-muted);margin:12px 0;">
          Pindahin hanya akan membuka port TCP <strong class="tabular-nums">${port}</strong> khusus untuk profil jaringan <strong>Private</strong> (WiFi rumah/kantor terpercaya) agar iPhone dapat terhubung.
        </p>
        <div class="copy-kv">
          <code style="font-size:12px;word-break:break-all;">${escapeHtml(previewCmd)}</code>
        </div>
        ${
          ui.firewallCommandPreview
            ? `<div style="margin-top:12px;font-size:13px;color:var(--teal-primary);font-weight:700;">${escapeHtml(ui.firewallCommandPreview)}</div>`
            : ''
        }
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:20px;">
          <button type="button" class="btn btn-ghost" data-action="close-modal">Batal</button>
          <button type="button" class="btn btn-primary" data-action="confirm-firewall" data-testid="confirm-firewall-btn">Ya, Izinkan Port ${port}</button>
        </div>
      </div>
    </div>
  `;
}

function renderQrModal(snap: AppSnapshot, ui: UiState): string {
  if (!ui.qrModalOpen) return '';
  const baseUrl = buildServerBaseUrl(snap.localIp, snap.config.port);
  return `
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-label="QR Code Koneksi Pindahin" data-testid="qr-modal">
      <div class="modal-card" style="max-width:410px;text-align:center;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;text-align:left;">
          <h2 style="margin:0;font-size:18px;font-weight:800;">Scan QR dari iPhone</h2>
          <button type="button" class="btn-icon btn-ghost" data-action="close-modal" data-testid="close-qr-modal" aria-label="Tutup jendela QR">
            ${iconSvg('x', 18)}
          </button>
        </div>

        <div class="qr-modal-plate">
          ${renderQrSvg(baseUrl, {
            sizePx: 224,
            marginModules: 2,
            ariaLabel: `Kode QR besar untuk ${baseUrl}`,
          })}
        </div>

        <div style="font-family:var(--font-display);font-size:18px;font-weight:800;color:var(--teal-deep);" class="tabular-nums">
          ${escapeHtml(baseUrl)}
        </div>
        <p style="font-size:13px;color:var(--text-muted);margin:6px 0 18px;">
          Arahkan kamera iPhone saat menjalankan action <strong>Scan QR or Barcode</strong> di iOS Shortcuts.
        </p>

        <div style="display:flex;justify-content:center;gap:10px;">
          <button type="button" class="btn btn-soft" data-action="copy-text" data-copy="${escapeHtml(baseUrl)}">
            ${iconSvg('copy', 15)}
            <span>Salin URL</span>
          </button>
          <button type="button" class="btn btn-primary" data-action="close-modal">Selesai</button>
        </div>
      </div>
    </div>
  `;
}

export function renderAppHtml(snap: AppSnapshot, ui: UiState): string {
  if (ui.page === 'welcome') {
    return `
      ${renderWelcome(snap)}
      ${ui.toast ? `<div class="toast-pill" role="status">${escapeHtml(ui.toast)}</div>` : ''}
    `;
  }

  const navItems: Array<{ id: Exclude<PageId, 'welcome'>; label: string; icon: IconName }> = [
    { id: 'beranda', label: 'Beranda', icon: 'home' },
    { id: 'riwayat', label: 'Riwayat', icon: 'history' },
    { id: 'tutorial', label: 'Tutorial', icon: 'book' },
    { id: 'pengaturan', label: 'Pengaturan', icon: 'settings' },
  ];

  let mainContent = '';
  if (ui.page === 'beranda') mainContent = renderBeranda(snap, ui);
  else if (ui.page === 'riwayat') mainContent = renderRiwayat(snap, ui);
  else if (ui.page === 'tutorial') mainContent = renderTutorial(snap, ui);
  else mainContent = renderPengaturan(snap, ui);

  return `
    <div class="app-shell">
      <aside class="sidebar">
        <div>
          <div class="brand-lockup">
            <span class="brand-mark">${iconSvg('wifi', 20)}</span>
            <span class="brand-name">Pindahin</span>
          </div>
          <nav class="nav-list" aria-label="Menu utama">
            <div class="nav-active-pill" aria-hidden="true"></div>
            ${navItems
              .map(
                (item) => `
              <button
                type="button"
                class="nav-item ${ui.page === item.id ? 'is-active' : ''}"
                data-action="navigate"
                data-page="${item.id}"
                data-testid="nav-${item.id}"
              >
                ${iconSvg(item.icon, 18)}
                <span>${item.label}</span>
              </button>
            `
              )
              .join('')}
          </nav>
        </div>

        <div class="sidebar-bottom">
          <div class="sidebar-conn-box">
            <div class="sidebar-conn-label">${snap.serverRunning ? 'Alamat WiFi Lokal' : 'Server Berhenti'}</div>
            <div class="sidebar-conn-val tabular-nums">${escapeHtml(snap.localIp)}:${snap.config.port}</div>
          </div>
        </div>
      </aside>

      <main class="main-viewport">
        <div class="main-inner">
          ${mainContent}
        </div>
      </main>
    </div>

    <input type="file" id="keluar-file-picker" multiple style="display:none;" />
    ${renderFolderDrawer(snap, ui)}
    ${renderFirewallModal(snap, ui)}
    ${renderQrModal(snap, ui)}
    ${ui.toast ? `<div class="toast-pill" role="status">${escapeHtml(ui.toast)}</div>` : ''}
  `;
}
