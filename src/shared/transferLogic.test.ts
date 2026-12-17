import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeFilename,
  resolveUniqueFilename,
  categorizeFilename,
  computePockets,
  buildServerBaseUrl,
  hasConnectionChanged,
  groupTransfersByDate,
  filterTransfers,
  formatBytes,
  flattenGroupedForVirtualList,
  computeVirtualSlice,
  type TransferRecord,
} from './transferLogic';

test('sanitizeFilename strips path traversal and illegal Windows chars', () => {
  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFilename('..\\..\\Windows\\System32\\cmd.exe'), 'cmd.exe');
  assert.equal(sanitizeFilename('libur:an<2026>?.jpg'), 'libur_an_2026__.jpg');
  assert.equal(sanitizeFilename('CON.txt'), '_CON.txt');
  assert.equal(sanitizeFilename('...'), 'file_masuk');
  assert.equal(sanitizeFilename(''), 'file_masuk');
});

test('resolveUniqueFilename appends incremental suffix without overwriting', () => {
  const existing = ['foto.jpg', 'foto (1).jpg', 'CATATAN.txt'];
  assert.equal(resolveUniqueFilename('foto.jpg', existing), 'foto (2).jpg');
  assert.equal(resolveUniqueFilename('FOTO.JPG', existing), 'FOTO (2).JPG');
  assert.equal(resolveUniqueFilename('catatan.txt', existing), 'catatan (1).txt');
  assert.equal(resolveUniqueFilename('baru.png', existing), 'baru.png');
});

test('categorizeFilename and computePockets classify files accurately', () => {
  assert.equal(categorizeFilename('IMG_2026.HEIC'), 'Foto');
  assert.equal(categorizeFilename('clip.MOV'), 'Video');
  assert.equal(categorizeFilename('laporan.pdf'), 'Dokumen');
  assert.equal(categorizeFilename('archive.bin'), 'Lainnya');

  const pockets = computePockets([
    { category: 'Foto', sizeBytes: 1500 },
    { category: 'Foto', sizeBytes: 2500 },
    { category: 'Video', sizeBytes: 500_000 },
    { category: 'Dokumen', sizeBytes: 1200 },
  ]);

  assert.deepEqual(
    pockets.map((p) => [p.category, p.count, p.totalBytes]),
    [
      ['Foto', 2, 4000],
      ['Video', 1, 500_000],
      ['Dokumen', 1, 1200],
      ['Lainnya', 0, 0],
    ]
  );
});

test('hasConnectionChanged and buildServerBaseUrl detect IP or port changes', () => {
  const base = { ip: '192.168.1.10', port: 8765 };
  assert.equal(buildServerBaseUrl(base.ip, base.port), 'http://192.168.1.10:8765');
  assert.equal(hasConnectionChanged({ ...base }, base), false);
  assert.equal(hasConnectionChanged({ ...base, port: 9000 }, base), true);
  assert.equal(hasConnectionChanged({ ...base, ip: '192.168.1.25' }, base), true);
});

test('groupTransfersByDate and filterTransfers work as expected', () => {
  const now = new Date('2026-12-16T15:00:00');
  const records: TransferRecord[] = [
    {
      id: '1',
      filename: 'Liburan.HEIC',
      sizeBytes: 2_000_000,
      transferredBytes: 2_000_000,
      direction: 'Masuk',
      category: 'Foto',
      status: 'completed',
      timestamp: '2026-12-16T14:20:00',
    },
    {
      id: '2',
      filename: 'Kontrak.pdf',
      sizeBytes: 400_000,
      transferredBytes: 400_000,
      direction: 'Keluar',
      category: 'Dokumen',
      status: 'completed',
      timestamp: '2026-12-15T10:15:00',
    },
  ];

  const grouped = groupTransfersByDate(records, now);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].label, 'Hari Ini');
  assert.equal(grouped[1].label, 'Kemarin');

  const filtered = filterTransfers(records, { query: 'libur', direction: 'Masuk' });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, '1');

  assert.equal(formatBytes(1024 * 1024 * 5.5), '5.5 MB');
});

test('flattenGroupedForVirtualList and computeVirtualSlice slice >200 items accurately', () => {
  const records: TransferRecord[] = Array.from({ length: 250 }, (_, idx) => ({
    id: `r-${idx}`,
    filename: `File_${idx}.jpg`,
    sizeBytes: 1024 * (idx + 1),
    transferredBytes: 1024 * (idx + 1),
    direction: idx % 2 === 0 ? 'Masuk' : 'Keluar',
    category: 'Foto',
    status: 'completed',
    timestamp: new Date(Date.now() - idx * 60_000).toISOString(),
  }));

  const grouped = groupTransfersByDate(records);
  const flat = flattenGroupedForVirtualList(grouped, 38, 68);
  assert.ok(flat.items.length > 250);

  const sliceTop = computeVirtualSlice(flat, 0, 500, 4);
  assert.equal(sliceTop.startIndex, 0);
  assert.ok(sliceTop.entries.length < 25);

  const sliceMid = computeVirtualSlice(flat, 4000, 500, 4);
  assert.ok(sliceMid.startIndex > 40);
  assert.ok(sliceMid.entries.length < 25);
});

