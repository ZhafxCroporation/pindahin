import './styles.css';
import {
  attachWillChangeLifecycle,
  animatePocketCountUps,
  animateServerMorph,
  observeLoopingElements,
  resetSidebarSliderCache,
  runViewTransition,
  setupIdleVisibilityPause,
  syncSidebarSlider,
  triggerConfettiBurst,
  triggerErrorShake,
  type TransitionDir,
} from './client/animations';
import {
  acknowledgeConnectionBanner,
  configureWindowsFirewall,
  deleteFolderFile,
  fetchSnapshot,
  openSystemFolder,
  sendFilesToKeluar,
  startServer,
  stopServer,
  subscribeEvents,
  triggerTestUploadForTutorial,
  updateSettings,
  type AppSnapshot,
} from './client/bridge';
import {
  renderAppHtml,
  renderVirtualizedRiwayatContent,
  type PageId,
  type UiState,
} from './client/views';
import { filterTransfers, type FileCategory, type TransferDirection } from './shared/transferLogic';

const rootEl = document.getElementById('app');
if (!rootEl) {
  throw new Error('Elemen #app tidak ditemukan.');
}

setupIdleVisibilityPause();

let snapshot: AppSnapshot | null = null;
let toastTimer: number | null = null;
let prevPocketCounts: Record<string, number> = {};
let prevTransferStatus = new Map<string, string>();
let virtualRafPending = false;

const ui: UiState = {
  page: 'welcome',
  loading: true,
  riwayatQuery: '',
  riwayatDirection: 'all',
  riwayatCategory: 'all',
  riwayatScrollTop: 0,
  tutorialStep: 1,
  step4BaselineUploadId: null,
  step4CompletedFilename: null,
  step4ConfettiPlayed: false,
  newTransferIds: new Set<string>(),
  justCompletedIds: new Set<string>(),
  portDraft: '8765',
  masukDraft: '',
  keluarDraft: '',
  uiError: null,
  toast: null,
  folderDrawer: null,
  firewallModalOpen: false,
  firewallCommandPreview: null,
  qrModalOpen: false,
  dragOver: false,
};

function showToast(message: string) {
  ui.toast = message;
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  render('none');
  toastTimer = window.setTimeout(() => {
    ui.toast = null;
    render('none');
  }, 2600);
}

function syncDraftsFromSnapshot(snap: AppSnapshot, force = false) {
  const activeId = document.activeElement?.id ?? '';
  if (force || activeId !== 'setting-port') {
    ui.portDraft = String(snap.config.port);
  }
  if (force || activeId !== 'setting-masuk') {
    ui.masukDraft = snap.config.masukDir;
  }
  if (force || activeId !== 'setting-keluar') {
    ui.keluarDraft = snap.config.keluarDir;
  }
}

function trackTransferDeltas(snap: AppSnapshot) {
  const nextNew = new Set<string>();
  const nextCompleted = new Set<string>();
  const isFirstLoad = prevTransferStatus.size === 0 && snap.history.length > 0;

  for (const item of snap.history) {
    const prev = prevTransferStatus.get(item.id);
    if (!isFirstLoad && prev === undefined) {
      nextNew.add(item.id);
    }
    if (prev === 'active' && item.status === 'completed') {
      nextCompleted.add(item.id);
    }
  }

  prevTransferStatus = new Map(snap.history.map((h) => [h.id, h.status]));
  if (nextNew.size > 0) {
    ui.newTransferIds = nextNew;
    window.setTimeout(() => {
      ui.newTransferIds.clear();
    }, 350);
  }
  if (nextCompleted.size > 0) {
    ui.justCompletedIds = nextCompleted;
    window.setTimeout(() => {
      ui.justCompletedIds.clear();
    }, 600);
  }
}

function checkStep4Detection(snap: AppSnapshot): boolean {
  if (ui.page === 'tutorial' && ui.tutorialStep === 4 && snap.lastUpload) {
    if (snap.lastUpload.id !== ui.step4BaselineUploadId) {
      const newlyDone = ui.step4CompletedFilename === null;
      ui.step4CompletedFilename = snap.lastUpload.filename;
      return newlyDone;
    }
  }
  return false;
}

function navigateTo(page: PageId) {
  const changed = ui.page !== page;
  const crossingShellBoundary = ui.page === 'welcome' || page === 'welcome';
  if (ui.page === 'welcome' && page !== 'welcome') {
    resetSidebarSliderCache();
  }
  ui.page = page;
  ui.uiError = null;
  if (page === 'tutorial' && ui.tutorialStep === 4 && snapshot) {
    ui.step4BaselineUploadId = snapshot.lastUpload?.id ?? null;
    ui.step4CompletedFilename = null;
    ui.step4ConfettiPlayed = false;
  }
  if (page === 'pengaturan' && snapshot) {
    syncDraftsFromSnapshot(snapshot, true);
  }
  render(changed && !crossingShellBoundary ? 'page' : 'none');
}

function setTutorialStep(nextStep: number) {
  const clamped = Math.min(7, Math.max(1, nextStep));
  const dir: TransitionDir = clamped > ui.tutorialStep ? 'wizard-next' : 'wizard-prev';
  ui.tutorialStep = clamped;
  if (ui.tutorialStep === 4 && snapshot) {
    ui.step4BaselineUploadId = snapshot.lastUpload?.id ?? null;
    ui.step4CompletedFilename = null;
    ui.step4ConfettiPlayed = false;
  }
  render(dir);
}

async function handleKeluarFiles(files: FileList | File[]) {
  if (!files || files.length === 0) return;
  try {
    const res = await sendFilesToKeluar(files);
    snapshot = res.snapshot;
    trackTransferDeltas(snapshot);
    showToast(`${res.files.length} file ditambahkan ke folder Keluar`);
  } catch (err) {
    ui.uiError = err instanceof Error ? err.message : 'Gagal menyalin file ke folder Keluar.';
    render('none');
    triggerErrorShake(rootEl!);
  }
}

function getPocketMap(snap: AppSnapshot): Record<string, number> {
  const map: Record<string, number> = {};
  for (const p of snap.pockets) {
    map[p.category] = p.count;
  }
  return map;
}

function bindVirtualRiwayatScroll() {
  const scroller = document.getElementById('riwayat-virtual-scroll');
  if (!scroller || !snapshot) return;
  scroller.scrollTop = ui.riwayatScrollTop;

  scroller.addEventListener(
    'scroll',
    () => {
      ui.riwayatScrollTop = scroller.scrollTop;
      if (virtualRafPending) return;
      virtualRafPending = true;
      requestAnimationFrame(() => {
        virtualRafPending = false;
        if (!snapshot) return;
        const filtered = filterTransfers(snapshot.history, {
          query: ui.riwayatQuery,
          direction: ui.riwayatDirection,
          category: ui.riwayatCategory,
        });
        scroller.innerHTML = renderVirtualizedRiwayatContent(filtered, ui.riwayatScrollTop, ui);
      });
    },
    { passive: true }
  );
}

function render(transitionDir: TransitionDir = 'none', hooks?: { serverToggle?: boolean; error?: boolean; confetti?: boolean }) {
  if (!rootEl || !snapshot) return;

  const currentPocketMap = getPocketMap(snapshot);
  const oldPocketMap = prevPocketCounts;
  prevPocketCounts = currentPocketMap;

  const paint = () => {
    const activeEl = document.activeElement as HTMLInputElement | null;
    const activeId = activeEl?.id || '';
    const selStart = typeof activeEl?.selectionStart === 'number' ? activeEl.selectionStart : null;
    const selEnd = typeof activeEl?.selectionEnd === 'number' ? activeEl.selectionEnd : null;

    rootEl.innerHTML = renderAppHtml(snapshot!, ui);

    if (activeId) {
      const restored = document.getElementById(activeId) as HTMLInputElement | null;
      if (restored) {
        restored.focus();
        if (selStart !== null && selEnd !== null && restored.type !== 'number') {
          try {
            restored.setSelectionRange(selStart, selEnd);
          } catch {
            // ignore unsupported input types
          }
        }
      }
    }

    if (ui.page !== 'welcome') {
      syncSidebarSlider(rootEl, ui.page);
    }
    if (ui.page === 'beranda') {
      animatePocketCountUps(rootEl, oldPocketMap, currentPocketMap);
    }
    if (ui.page === 'riwayat') {
      bindVirtualRiwayatScroll();
    }
    if (hooks?.serverToggle) animateServerMorph(rootEl);
    if (hooks?.error) triggerErrorShake(rootEl);
    if (hooks?.confetti && !ui.step4ConfettiPlayed) {
      ui.step4ConfettiPlayed = true;
      const box = rootEl.querySelector<HTMLElement>('[data-testid="tutorial-step4-status"]');
      triggerConfettiBurst(box);
    }

    observeLoopingElements(rootEl);
    attachWillChangeLifecycle(rootEl);
  };

  runViewTransition(paint, transitionDir);
}

// Delegated click handlers
rootEl.addEventListener('click', async (evt) => {
  const target = (evt.target as HTMLElement).closest<HTMLElement>('[data-action]');
  if (!target || !snapshot) return;

  const action = target.dataset.action;

  try {
    if (action === 'navigate') {
      const page = target.dataset.page as PageId;
      navigateTo(page);
      return;
    }

    if (action === 'dismiss-error') {
      ui.uiError = null;
      render('none');
      return;
    }

    if (action === 'open-qr-modal') {
      ui.qrModalOpen = true;
      render('none');
      return;
    }

    if (action === 'copy-text') {
      const val = target.dataset.copy ?? '';
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(val);
      }
      showToast('Berhasil disalin ke clipboard');
      return;
    }

    if (action === 'toggle-server') {
      snapshot = snapshot.serverRunning ? await stopServer() : await startServer();
      ui.uiError = null;
      render('none', { serverToggle: true });
      showToast(snapshot.serverRunning ? 'Server Pindahin aktif' : 'Server Pindahin dihentikan');
      return;
    }

    if (action === 'pick-keluar-file') {
      const picker = document.getElementById('keluar-file-picker') as HTMLInputElement | null;
      picker?.click();
      return;
    }

    if (action === 'open-folder-masuk') {
      const openedNative = await openSystemFolder('masuk');
      if (!openedNative) {
        ui.folderDrawer = 'masuk';
        render('none');
      }
      return;
    }

    if (action === 'open-folder-keluar') {
      const openedNative = await openSystemFolder('keluar');
      if (!openedNative) {
        ui.folderDrawer = 'keluar';
        render('none');
      }
      return;
    }

    if (action === 'delete-folder-file') {
      const folder = target.dataset.folder as 'masuk' | 'keluar';
      const filename = target.dataset.filename ?? '';
      snapshot = await deleteFolderFile(folder, filename);
      showToast(`File ${filename} dihapus`);
      return;
    }

    if (action === 'close-modal') {
      ui.folderDrawer = null;
      ui.firewallModalOpen = false;
      ui.firewallCommandPreview = null;
      ui.qrModalOpen = false;
      render('none');
      return;
    }

    if (action === 'goto-tutorial') {
      navigateTo('tutorial');
      return;
    }

    if (action === 'goto-riwayat') {
      navigateTo('riwayat');
      return;
    }

    if (action === 'filter-pocket') {
      const cat = target.dataset.category as FileCategory;
      ui.riwayatCategory = cat;
      ui.riwayatDirection = 'all';
      ui.riwayatScrollTop = 0;
      navigateTo('riwayat');
      return;
    }

    if (action === 'set-riwayat-dir') {
      ui.riwayatDirection = (target.dataset.value as 'all' | TransferDirection) ?? 'all';
      ui.riwayatScrollTop = 0;
      render('none');
      return;
    }

    if (action === 'set-riwayat-cat') {
      ui.riwayatCategory = (target.dataset.value as 'all' | FileCategory) ?? 'all';
      ui.riwayatScrollTop = 0;
      render('none');
      return;
    }

    if (action === 'tutorial-prev') {
      setTutorialStep(ui.tutorialStep - 1);
      return;
    }

    if (action === 'tutorial-next') {
      setTutorialStep(ui.tutorialStep + 1);
      return;
    }

    if (action === 'welcome-tutorial') {
      snapshot = await updateSettings({ welcomeSeen: true });
      navigateTo('tutorial');
      return;
    }

    if (action === 'welcome-beranda') {
      snapshot = await updateSettings({ welcomeSeen: true, tutorialCompleted: true });
      navigateTo('beranda');
      return;
    }

    if (action === 'finish-tutorial') {
      snapshot = await updateSettings({ welcomeSeen: true, tutorialCompleted: true });
      navigateTo('beranda');
      return;
    }

    if (action === 'simulate-step4-upload') {
      await triggerTestUploadForTutorial();
      snapshot = await fetchSnapshot();
      trackTransferDeltas(snapshot);
      const newlyDone = checkStep4Detection(snapshot);
      render('none', { confetti: newlyDone });
      return;
    }

    if (action === 'ack-baseline') {
      snapshot = await acknowledgeConnectionBanner();
      showToast('Status shortcut iPhone ditandai sudah diperbarui');
      return;
    }

    if (action === 'open-firewall-modal') {
      ui.firewallModalOpen = true;
      ui.firewallCommandPreview = null;
      render('none');
      return;
    }

    if (action === 'confirm-firewall') {
      const result = await configureWindowsFirewall();
      snapshot = result.snapshot;
      ui.firewallCommandPreview = result.note;
      showToast('Aturan Windows Firewall profil Private diperbarui');
      return;
    }
  } catch (err) {
    ui.uiError = err instanceof Error ? err.message : 'Terjadi kesalahan saat memproses aksi.';
    render('none', { error: true });
  }
});

// Delegated input & change handlers
rootEl.addEventListener('input', (evt) => {
  const el = evt.target as HTMLInputElement;
  if (el.id === 'riwayat-search') {
    ui.riwayatQuery = el.value;
    ui.riwayatScrollTop = 0;
    render('none');
  } else if (el.id === 'beranda-search') {
    ui.riwayatQuery = el.value;
  } else if (el.id === 'setting-port') {
    ui.portDraft = el.value;
  } else if (el.id === 'setting-masuk') {
    ui.masukDraft = el.value;
  } else if (el.id === 'setting-keluar') {
    ui.keluarDraft = el.value;
  }
});

rootEl.addEventListener('keydown', (evt) => {
  const el = evt.target as HTMLInputElement;
  if (el.id === 'beranda-search' && evt.key === 'Enter') {
    evt.preventDefault();
    ui.riwayatQuery = el.value;
    ui.riwayatScrollTop = 0;
    navigateTo('riwayat');
    const riwayatInput = document.getElementById('riwayat-search') as HTMLInputElement | null;
    riwayatInput?.focus();
  }
});

rootEl.addEventListener('change', async (evt) => {
  const el = evt.target as HTMLInputElement;
  if (el.id === 'keluar-file-picker' && el.files) {
    await handleKeluarFiles(el.files);
    el.value = '';
  }
});

rootEl.addEventListener('submit', async (evt) => {
  const form = evt.target as HTMLFormElement;
  evt.preventDefault();
  try {
    if (form.id === 'settings-port-form') {
      const port = Number(ui.portDraft);
      snapshot = await updateSettings({ port });
      ui.uiError = null;
      showToast(`Port server diperbarui ke ${port}`);
    } else if (form.id === 'settings-folders-form') {
      snapshot = await updateSettings({
        masukDir: ui.masukDraft,
        keluarDir: ui.keluarDraft,
      });
      ui.uiError = null;
      showToast('Lokasi folder Masuk dan Keluar disimpan');
    }
  } catch (err) {
    ui.uiError = err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.';
    render('none', { error: true });
  }
});

// Drag & drop support for Kirim ke iPhone
rootEl.addEventListener('dragover', (evt) => {
  if (ui.page !== 'beranda') return;
  evt.preventDefault();
  if (!ui.dragOver) {
    ui.dragOver = true;
    const dz = document.getElementById('keluar-dropzone');
    dz?.classList.add('is-dragover');
  }
});

rootEl.addEventListener('dragleave', (evt) => {
  if (ui.page !== 'beranda') return;
  if ((evt.target as HTMLElement).id === 'keluar-dropzone') {
    ui.dragOver = false;
    const dz = document.getElementById('keluar-dropzone');
    dz?.classList.remove('is-dragover');
  }
});

rootEl.addEventListener('drop', async (evt) => {
  if (ui.page !== 'beranda') return;
  evt.preventDefault();
  ui.dragOver = false;
  const dz = document.getElementById('keluar-dropzone');
  dz?.classList.remove('is-dragover');
  if (evt.dataTransfer?.files?.length) {
    await handleKeluarFiles(evt.dataTransfer.files);
  }
});

// Boot application with lightweight skeleton placeholder while loading
async function boot() {
  rootEl!.innerHTML = `
    <div style="max-width:720px;margin:80px auto;padding:24px;">
      <div class="skeleton-bar" style="width:180px;height:24px;margin-bottom:16px;"></div>
      <div class="skeleton-bar" style="width:100%;height:120px;border-radius:20px;margin-bottom:14px;"></div>
      <div class="skeleton-bar" style="width:80%;height:16px;"></div>
    </div>
  `;

  try {
    snapshot = await fetchSnapshot();
    ui.loading = false;
    syncDraftsFromSnapshot(snapshot, true);
    prevPocketCounts = getPocketMap(snapshot);
    prevTransferStatus = new Map(snapshot.history.map((h) => [h.id, h.status]));

    const params = new URLSearchParams(window.location.search);
    const autostart = params.get('autostart') === '1';

    if (autostart) {
      ui.page = 'beranda';
    } else if (!snapshot.config.welcomeSeen) {
      ui.page = 'welcome';
    } else if (!snapshot.config.tutorialCompleted) {
      ui.page = 'tutorial';
    } else {
      ui.page = 'beranda';
    }

    render('none');

    subscribeEvents((nextSnap) => {
      snapshot = nextSnap;
      syncDraftsFromSnapshot(nextSnap, false);
      trackTransferDeltas(nextSnap);
      const newlyDone = checkStep4Detection(nextSnap);
      render('none', { confetti: newlyDone });
    });
  } catch (err) {
    rootEl!.innerHTML = `
      <div style="max-width:540px;margin:60px auto;padding:28px;background:#fff;border-radius:24px;border:1px solid #E6EFEF;">
        <h1 style="margin:0 0 8px;font-size:22px;font-family:var(--font-display);">Gagal Memuat Pindahin</h1>
        <p style="margin:0;color:#557674;">${err instanceof Error ? err.message : 'Server lokal tidak merespons.'}</p>
      </div>
    `;
  }
}

void boot();
