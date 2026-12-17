import type {
  ConnectionSnapshot,
  FileEntry,
  PocketSummary,
  TransferRecord,
} from '../shared/transferLogic';
import type { AppConfig, LastUploadNotification } from '../server/transferCore';

export interface AppSnapshot {
  config: AppConfig;
  serverRunning: boolean;
  serverError: string | null;
  localIp: string;
  connectionChanged: boolean;
  pockets: PocketSummary[];
  history: TransferRecord[];
  masukFiles: FileEntry[];
  keluarFiles: FileEntry[];
  lastUpload: LastUploadNotification | null;
}

interface TauriGlobal {
  core?: {
    invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
  event?: {
    listen: <T>(
      event: string,
      handler: (event: { payload: T }) => void
    ) => Promise<() => void>;
  };
}

function getTauriGlobal(): TauriGlobal | null {
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriGlobal; __TAURI__?: TauriGlobal };
  return w.__TAURI__ ?? w.__TAURI_INTERNALS__ ?? null;
}

function getTauriInvoke() {
  return getTauriGlobal()?.core?.invoke ?? null;
}

export const isTauriRuntime = (): boolean => getTauriInvoke() !== null;

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = (await res.json()) as T & { ok?: boolean; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Permintaan gagal (${res.status})`);
  }
  return data;
}

export async function fetchSnapshot(): Promise<AppSnapshot> {
  const invoke = getTauriInvoke();
  if (invoke) {
    return invoke<AppSnapshot>('get_app_state');
  }
  return jsonRequest<AppSnapshot>('/api/state');
}

export function subscribeEvents(onSnapshot: (snap: AppSnapshot) => void): () => void {
  const tauri = getTauriGlobal();
  if (tauri?.core?.invoke) {
    if (tauri.event?.listen) {
      let unlisten: (() => void) | null = null;
      let disposed = false;
      void tauri.event
        .listen<AppSnapshot>('pindahin-state', (evt) => {
          if (!disposed && evt.payload) onSnapshot(evt.payload);
        })
        .then((fn) => {
          if (disposed) fn();
          else unlisten = fn;
        })
        .catch(() => {});
      return () => {
        disposed = true;
        unlisten?.();
      };
    }
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        void fetchSnapshot().then(onSnapshot).catch(() => {});
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }

  const es = new EventSource('/api/events');
  es.onmessage = (evt) => {
    try {
      const parsed = JSON.parse(evt.data) as AppSnapshot;
      onSnapshot(parsed);
    } catch {
      // ignore parse glitches
    }
  };
  return () => es.close();
}

export async function startServer(): Promise<AppSnapshot> {
  const invoke = getTauriInvoke();
  if (invoke) {
    return invoke<AppSnapshot>('start_server');
  }
  const res = await jsonRequest<{ snapshot: AppSnapshot }>('/api/server/start', { method: 'POST' });
  return res.snapshot;
}

export async function stopServer(): Promise<AppSnapshot> {
  const invoke = getTauriInvoke();
  if (invoke) {
    return invoke<AppSnapshot>('stop_server');
  }
  const res = await jsonRequest<{ snapshot: AppSnapshot }>('/api/server/stop', { method: 'POST' });
  return res.snapshot;
}

export async function updateSettings(payload: {
  port?: number;
  masukDir?: string;
  keluarDir?: string;
  welcomeSeen?: boolean;
  tutorialCompleted?: boolean;
}): Promise<AppSnapshot> {
  const invoke = getTauriInvoke();
  if (invoke) {
    return invoke<AppSnapshot>('update_settings', { payload });
  }
  const res = await jsonRequest<{ snapshot: AppSnapshot }>('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.snapshot;
}

export async function acknowledgeConnectionBanner(): Promise<AppSnapshot> {
  const invoke = getTauriInvoke();
  if (invoke) {
    return invoke<AppSnapshot>('acknowledge_baseline');
  }
  const res = await jsonRequest<{ snapshot: AppSnapshot }>('/api/baseline/ack', { method: 'POST' });
  return res.snapshot;
}

export async function configureWindowsFirewall(): Promise<{
  command: string;
  note: string;
  snapshot: AppSnapshot;
}> {
  const invoke = getTauriInvoke();
  if (invoke) {
    return invoke('configure_firewall');
  }
  return jsonRequest('/api/firewall/configure', { method: 'POST' });
}

export async function sendFilesToKeluar(files: FileList | File[]): Promise<{
  files: string[];
  snapshot: AppSnapshot;
}> {
  const invoke = getTauriInvoke();
  if (invoke) {
    const names: string[] = [];
    let latestSnap: AppSnapshot | null = null;
    for (const file of Array.from(files)) {
      const buf = new Uint8Array(await file.arrayBuffer());
      latestSnap = await invoke<AppSnapshot>('send_file_to_keluar', {
        filename: file.name,
        bytes: Array.from(buf),
      });
      names.push(file.name);
    }
    return {
      files: names,
      snapshot: latestSnap ?? (await fetchSnapshot()),
    };
  }

  const form = new FormData();
  for (const file of Array.from(files)) {
    form.append('file', file, file.name);
  }
  return jsonRequest('/api/keluar/upload', {
    method: 'POST',
    body: form,
  });
}

export async function deleteFolderFile(folder: 'masuk' | 'keluar', name: string): Promise<AppSnapshot> {
  const invoke = getTauriInvoke();
  if (invoke) {
    return invoke<AppSnapshot>('delete_folder_file', { folder, filename: name });
  }
  const res = await jsonRequest<{ snapshot: AppSnapshot }>(
    `/api/folders/${folder}/file/${encodeURIComponent(name)}`,
    { method: 'DELETE' }
  );
  return res.snapshot;
}

export async function openSystemFolder(folder: 'masuk' | 'keluar'): Promise<boolean> {
  const invoke = getTauriInvoke();
  if (invoke) {
    await invoke('open_folder', { folder });
    return true;
  }
  return false; // Caller opens in-app Folder Drawer in web preview
}

export async function triggerTestUploadForTutorial(): Promise<void> {
  const invoke = getTauriInvoke();
  if (invoke) {
    await invoke<AppSnapshot>('trigger_tutorial_test_upload');
    return;
  }

  const form = new FormData();
  const sampleContent = new Blob(['Pindahin iPhone shortcut test upload'], { type: 'image/jpeg' });
  form.append('file', sampleContent, 'Tes_Foto_iPhone.jpg');

  const res = await fetch('/upload', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Gagal tes upload (${res.status})`);
  }
}

export type { ConnectionSnapshot };
