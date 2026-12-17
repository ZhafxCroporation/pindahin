export type FileCategory = 'Foto' | 'Video' | 'Dokumen' | 'Lainnya';
export type TransferDirection = 'Masuk' | 'Keluar';
export type TransferStatus = 'active' | 'completed' | 'failed';

export interface TransferRecord {
  id: string;
  filename: string;
  sizeBytes: number;
  transferredBytes: number;
  direction: TransferDirection;
  category: FileCategory;
  status: TransferStatus;
  timestamp: string;
  errorMessage?: string;
}

export interface FileEntry {
  name: string;
  sizeBytes: number;
  modifiedAt: string;
  category: FileCategory;
  folder: TransferDirection;
}

export interface PocketSummary {
  category: FileCategory;
  count: number;
  totalBytes: number;
}

export interface ConnectionSnapshot {
  ip: string;
  port: number;
}

export function buildServerBaseUrl(ip: string, port: number): string {
  return `http://${ip}:${port}`;
}

const WINDOWS_RESERVED_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

const PHOTO_EXTS = new Set([
  'jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'gif', 'raw', 'dng', 'bmp', 'tiff', 'tif',
]);
const VIDEO_EXTS = new Set([
  'mp4', 'mov', 'm4v', 'avi', 'mkv', 'webm', '3gp', 'mts',
]);
const DOC_EXTS = new Set([
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'md', 'rtf', 'pages', 'numbers', 'key', 'json', 'zip',
]);

export function sanitizeFilename(rawName: string): string {
  // Strip any directory segments (Unix or Windows) to prevent path traversal
  const withoutNulls = rawName.replace(/\0/g, '');
  const segments = withoutNulls.split(/[/\\]+/).filter(Boolean);
  let base = segments.length > 0 ? segments[segments.length - 1] : '';

  // Reject pure traversal segments
  if (base === '.' || base === '..') {
    base = '';
  }

  // Replace Windows-forbidden characters and control chars
  base = base
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .replace(/[. ]+$/, '');

  if (!base) {
    return 'file_masuk';
  }

  // Split stem and extension safely
  const lastDot = base.lastIndexOf('.');
  let stem = lastDot > 0 ? base.slice(0, lastDot) : base;
  let ext = lastDot > 0 ? base.slice(lastDot) : '';

  if (WINDOWS_RESERVED_NAMES.has(stem.toUpperCase())) {
    stem = `_${stem}`;
  }

  // Bound length while preserving extension
  const maxStemLen = Math.max(16, 200 - ext.length);
  if (stem.length > maxStemLen) {
    stem = stem.slice(0, maxStemLen);
  }

  return `${stem}${ext}`;
}

export function resolveUniqueFilename(
  desiredName: string,
  existingNames: Iterable<string>
): string {
  const safeName = sanitizeFilename(desiredName);
  const existingLower = new Set<string>();
  for (const name of existingNames) {
    existingLower.add(name.toLowerCase());
  }

  if (!existingLower.has(safeName.toLowerCase())) {
    return safeName;
  }

  const lastDot = safeName.lastIndexOf('.');
  const stem = lastDot > 0 ? safeName.slice(0, lastDot) : safeName;
  const ext = lastDot > 0 ? safeName.slice(lastDot) : '';

  let counter = 1;
  while (counter < 100_000) {
    const candidate = `${stem} (${counter})${ext}`;
    if (!existingLower.has(candidate.toLowerCase())) {
      return candidate;
    }
    counter += 1;
  }
  return `${stem} (${Date.now()})${ext}`;
}

export function categorizeFilename(filename: string): FileCategory {
  const clean = filename.trim().toLowerCase();
  const lastDot = clean.lastIndexOf('.');
  if (lastDot < 0 || lastDot === clean.length - 1) {
    return 'Lainnya';
  }
  const ext = clean.slice(lastDot + 1);
  if (PHOTO_EXTS.has(ext)) return 'Foto';
  if (VIDEO_EXTS.has(ext)) return 'Video';
  if (DOC_EXTS.has(ext)) return 'Dokumen';
  return 'Lainnya';
}

export function computePockets(files: Pick<FileEntry, 'category' | 'sizeBytes'>[]): PocketSummary[] {
  const map: Record<FileCategory, PocketSummary> = {
    Foto: { category: 'Foto', count: 0, totalBytes: 0 },
    Video: { category: 'Video', count: 0, totalBytes: 0 },
    Dokumen: { category: 'Dokumen', count: 0, totalBytes: 0 },
    Lainnya: { category: 'Lainnya', count: 0, totalBytes: 0 },
  };
  for (const file of files) {
    const bucket = map[file.category] ?? map.Lainnya;
    bucket.count += 1;
    bucket.totalBytes += Math.max(0, file.sizeBytes);
  }
  return [map.Foto, map.Video, map.Dokumen, map.Lainnya];
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  if (idx === 0) return `${Math.round(value)} B`;
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function hasConnectionChanged(
  current: ConnectionSnapshot,
  baseline: ConnectionSnapshot | null | undefined
): boolean {
  if (!baseline) return false;
  return current.ip !== baseline.ip || current.port !== baseline.port;
}

export interface TransferFilterOptions {
  query?: string;
  direction?: 'all' | TransferDirection;
  category?: 'all' | FileCategory;
}

export function filterTransfers(
  records: TransferRecord[],
  options: TransferFilterOptions
): TransferRecord[] {
  const query = (options.query ?? '').trim().toLowerCase();
  const dir = options.direction ?? 'all';
  const cat = options.category ?? 'all';

  return records.filter((item) => {
    if (dir !== 'all' && item.direction !== dir) return false;
    if (cat !== 'all' && item.category !== cat) return false;
    if (query && !item.filename.toLowerCase().includes(query)) return false;
    return true;
  });
}

export interface DateGroup {
  dateKey: string;
  label: string;
  items: TransferRecord[];
}

export function groupTransfersByDate(
  records: TransferRecord[],
  now = new Date()
): DateGroup[] {
  const sorted = [...records].sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );

  const todayKey = toLocalDateKey(now);
  const yesterday = new Date(now.getTime() - 86_400_000);
  const yesterdayKey = toLocalDateKey(yesterday);

  const groups = new Map<string, DateGroup>();
  for (const item of sorted) {
    const dt = new Date(item.timestamp);
    const key = Number.isNaN(dt.getTime()) ? 'unknown' : toLocalDateKey(dt);
    let group = groups.get(key);
    if (!group) {
      let label = 'Lainnya';
      if (key === todayKey) {
        label = 'Hari Ini';
      } else if (key === yesterdayKey) {
        label = 'Kemarin';
      } else if (key !== 'unknown') {
        label = formatIndonesianDate(dt);
      }
      group = { dateKey: key, label, items: [] };
      groups.set(key, group);
    }
    group.items.push(item);
  }

  return Array.from(groups.values());
}

function toLocalDateKey(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const MONTHS_ID = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
];

function formatIndonesianDate(dt: Date): string {
  const day = dt.getDate();
  const month = MONTHS_ID[dt.getMonth()] ?? 'Jan';
  const year = dt.getFullYear();
  return `${day} ${month} ${year}`;
}

export function formatTimeHHMM(isoString: string): string {
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return '--:--';
  return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
}

export type VirtualRiwayatEntry =
  | { kind: 'header'; label: string; height: number }
  | { kind: 'row'; item: TransferRecord; height: number };

export interface VirtualSliceResult {
  entries: Array<{ entry: VirtualRiwayatEntry; offsetTop: number }>;
  totalHeight: number;
  startIndex: number;
  endIndex: number;
}

export function flattenGroupedForVirtualList(
  groups: DateGroup[],
  headerHeight = 38,
  rowHeight = 68
): { items: VirtualRiwayatEntry[]; offsets: number[]; totalHeight: number } {
  const items: VirtualRiwayatEntry[] = [];
  const offsets: number[] = [];
  let cursor = 0;

  for (const g of groups) {
    offsets.push(cursor);
    items.push({ kind: 'header', label: g.label, height: headerHeight });
    cursor += headerHeight;
    for (const item of g.items) {
      offsets.push(cursor);
      items.push({ kind: 'row', item, height: rowHeight });
      cursor += rowHeight;
    }
  }

  return { items, offsets, totalHeight: cursor };
}

export function computeVirtualSlice(
  flat: { items: VirtualRiwayatEntry[]; offsets: number[]; totalHeight: number },
  scrollTop: number,
  viewportHeight: number,
  overscan = 6
): VirtualSliceResult {
  const { items, offsets, totalHeight } = flat;
  if (items.length === 0) {
    return { entries: [], totalHeight: 0, startIndex: 0, endIndex: 0 };
  }

  const clampedTop = Math.max(0, scrollTop);
  const bottom = clampedTop + Math.max(100, viewportHeight);

  // Binary search first item intersecting viewport
  let lo = 0;
  let hi = items.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid] + items[mid].height <= clampedTop) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  const startIndex = Math.max(0, lo - overscan);
  let endIndex = lo;
  while (endIndex < items.length && offsets[endIndex] < bottom) {
    endIndex += 1;
  }
  endIndex = Math.min(items.length, endIndex + overscan);

  const entries: Array<{ entry: VirtualRiwayatEntry; offsetTop: number }> = [];
  for (let i = startIndex; i < endIndex; i += 1) {
    entries.push({ entry: items[i], offsetTop: offsets[i] });
  }

  return { entries, totalHeight, startIndex, endIndex };
}

