import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { TransferEngine } from './transferCore';

async function createTestEngine() {
  const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'pindahin-test-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const engine = new TransferEngine({
    dataDir: tempRoot,
    defaultPort: port,
    seedDemoFiles: false,
    bindLanServer: true,
  });
  await engine.init(false);
  const snap = await engine.getSnapshot();
  return { engine, tempRoot, port: snap.config.port, snap };
}

function sendMultipartStream(
  port: number,
  filename: string,
  totalBytes: number,
  abortAfterBytes?: number
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const boundary = '----PindahinTestBoundary7f8a9b';
    const header = Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
        `Content-Type: application/octet-stream\r\n\r\n`
    );
    const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
    const contentLength = header.length + totalBytes + footer.length;

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/upload',
        method: 'POST',
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': String(contentLength),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf-8'),
          });
        });
      }
    );

    req.on('error', (err) => {
      if (abortAfterBytes !== undefined) {
        resolve({ status: 0, body: err.message });
      } else {
        reject(err);
      }
    });

    const chunkSize = 1024 * 1024;
    const zeroChunk = Buffer.alloc(chunkSize, 0x41);
    let remaining = totalBytes;
    let sentSoFar = 0;
    let stage: 'header' | 'body' | 'footer' | 'done' = 'header';

    const stream = new Readable({
      read() {
        if (stage === 'header') {
          stage = 'body';
          this.push(header);
          return;
        }
        if (stage === 'body') {
          if (remaining <= 0) {
            stage = 'footer';
            this.push(footer);
            return;
          }
          const toSend = Math.min(chunkSize, remaining);
          remaining -= toSend;
          sentSoFar += toSend;
          this.push(toSend === chunkSize ? zeroChunk : zeroChunk.subarray(0, toSend));

          if (abortAfterBytes !== undefined && sentSoFar >= abortAfterBytes) {
            stage = 'done';
            setTimeout(() => {
              req.destroy(new Error('Simulated network drop'));
            }, 60);
          }
          return;
        }
        if (stage === 'footer') {
          stage = 'done';
          this.push(null);
        }
      },
    });

    stream.pipe(req);
  });
}

test('streaming 500 MB upload completes atomically without PIN and zero .part leftover', async () => {
  const ctx = await createTestEngine();
  try {
    const size500MB = 500 * 1024 * 1024;
    const res = await sendMultipartStream(ctx.port, 'Video_Liburan_4K.mp4', size500MB);
    assert.equal(res.status, 200);
    const parsed = JSON.parse(res.body) as { ok: boolean; files: Array<{ filename: string; sizeBytes: number }> };
    assert.equal(parsed.ok, true);
    assert.equal(parsed.files[0].filename, 'Video_Liburan_4K.mp4');
    assert.equal(parsed.files[0].sizeBytes, size500MB);

    const masukEntries = await fsp.readdir(ctx.snap.config.masukDir);
    assert.equal(masukEntries.includes('Video_Liburan_4K.mp4'), true);
    assert.equal(masukEntries.some((n) => n.endsWith('.part')), false);

    const stat = await fsp.stat(path.join(ctx.snap.config.masukDir, 'Video_Liburan_4K.mp4'));
    assert.equal(stat.size, size500MB);
  } finally {
    await ctx.engine.close();
    await fsp.rm(ctx.tempRoot, { recursive: true, force: true });
  }
});

test('download works without PIN, errors when Keluar is empty, then streams newest file', async () => {
  const ctx = await createTestEngine();
  try {
    const emptyRes = await fetch(`http://127.0.0.1:${ctx.port}/download`);
    assert.equal(emptyRes.status, 404);
    const emptyJson = (await emptyRes.json()) as { ok: boolean; error: string };
    assert.equal(emptyJson.ok, false);
    assert.match(emptyJson.error, /Folder Keluar kosong/i);

    const olderPath = path.join(ctx.snap.config.keluarDir, 'lama.txt');
    const newerPath = path.join(ctx.snap.config.keluarDir, 'terbaru.txt');
    await fsp.writeFile(olderPath, 'isi lama');
    await fsp.utimes(olderPath, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    await fsp.writeFile(newerPath, 'isi paling baru');

    const dlRes = await fetch(`http://127.0.0.1:${ctx.port}/download`);
    assert.equal(dlRes.status, 200);
    const text = await dlRes.text();
    assert.equal(text, 'isi paling baru');
  } finally {
    await ctx.engine.close();
    await fsp.rm(ctx.tempRoot, { recursive: true, force: true });
  }
});

test('duplicate filenames become foto (1).jpg and traversal is sanitized', async () => {
  const ctx = await createTestEngine();
  try {
    const first = await sendMultipartStream(ctx.port, 'foto.jpg', 1024);
    assert.equal(first.status, 200);

    const second = await sendMultipartStream(ctx.port, 'foto.jpg', 2048);
    assert.equal(second.status, 200);
    const secondJson = JSON.parse(second.body) as { files: Array<{ filename: string }> };
    assert.equal(secondJson.files[0].filename, 'foto (1).jpg');

    const traversal = await sendMultipartStream(ctx.port, '../../rahasia.txt', 512);
    assert.equal(traversal.status, 200);
    const travJson = JSON.parse(traversal.body) as { files: Array<{ filename: string }> };
    assert.equal(travJson.files[0].filename, 'rahasia.txt');
    assert.equal(fs.existsSync(path.join(ctx.snap.config.masukDir, 'rahasia.txt')), true);
  } finally {
    await ctx.engine.close();
    await fsp.rm(ctx.tempRoot, { recursive: true, force: true });
  }
});

test('interrupted upload cleans up .part file and keeps Masuk clean', async () => {
  const ctx = await createTestEngine();
  try {
    await sendMultipartStream(ctx.port, 'video_putus.mp4', 20 * 1024 * 1024, 2 * 1024 * 1024);
    await new Promise((r) => setTimeout(r, 150));

    const entries = await fsp.readdir(ctx.snap.config.masukDir);
    assert.equal(entries.includes('video_putus.mp4'), false);
    assert.equal(entries.some((e) => e.endsWith('.part')), false);

    const after = await ctx.engine.getSnapshot();
    const failed = after.history.find((h) => h.filename === 'video_putus.mp4');
    assert.ok(failed);
    assert.equal(failed.status, 'failed');
  } finally {
    await ctx.engine.close();
    await fsp.rm(ctx.tempRoot, { recursive: true, force: true });
  }
});
