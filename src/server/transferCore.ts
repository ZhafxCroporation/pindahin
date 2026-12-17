import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import Busboy from 'busboy';
import express, { type Request, type Response, type Router } from 'express';
import {
  categorizeFilename,
  computePockets,
  hasConnectionChanged,
  resolveUniqueFilename,
  sanitizeFilename,
  type ConnectionSnapshot,
  type FileEntry,
  type PocketSummary,
  type TransferDirection,
  type TransferRecord,
} from '../shared/transferLogic';

export interface AppConfig {
  port: number;
  masukDir: string;
  keluarDir: string;
  welcomeSeen: boolean;
  tutorialCompleted: boolean;
  firewallConfigured: boolean;
  firewallPort: number | null;
  baselineSnapshot: ConnectionSnapshot | null;
}

export interface LastUploadNotification {
  id: string;
  filename: string;
  sizeBytes: number;
  timestamp: string;
}

export interface TransferServerOptions {
  dataDir?: string;
  defaultPort?: number;
  seedDemoFiles?: boolean;
  bindLanServer?: boolean;
}

export function detectLocalLanIp(): string {
  const nets = os.networkInterfaces();
  let fallback: string | null = null;
  for (const name of Object.keys(nets)) {
    const addrs = nets[name];
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        if (
          addr.address.startsWith('192.168.') ||
          addr.address.startsWith('10.') ||
          /^172\.(1[6-9]|2\d|3[0-1])\./.test(addr.address)
        ) {
          return addr.address;
        }
        if (!fallback) fallback = addr.address;
      }
    }
  }
  return fallback ?? '127.0.0.1';
}

export class TransferEngine {
  private readonly dataDir: string;
  private readonly configPath: string;
  private readonly historyPath: string;
  private readonly sseClients = new Set<Response>();
  private readonly bindLanServer: boolean;

  private config: AppConfig;
  private history: TransferRecord[] = [];
  private serverRunning = true;
  private serverError: string | null = null;
  private lanHttpServer: http.Server | null = null;
  private lastUpload: LastUploadNotification | null = null;

  constructor(options: TransferServerOptions = {}) {
    this.dataDir = path.resolve(options.dataDir ?? path.join(process.cwd(), '.pindahin-data'));
    this.configPath = path.join(this.dataDir, 'config.json');
    this.historyPath = path.join(this.dataDir, 'history.json');
    this.bindLanServer = options.bindLanServer ?? true;

    const defaultMasuk = path.join(this.dataDir, 'Downloads', 'KirimKePC', 'Masuk');
    const defaultKeluar = path.join(this.dataDir, 'Downloads', 'KirimKePC', 'Keluar');
    const localIp = detectLocalLanIp();
    const defaultPort = options.defaultPort ?? 8765;

    this.config = {
      port: defaultPort,
      masukDir: defaultMasuk,
      keluarDir: defaultKeluar,
      welcomeSeen: false,
      tutorialCompleted: false,
      firewallConfigured: false,
      firewallPort: null,
      baselineSnapshot: {
        ip: localIp,
        port: defaultPort,
      },
    };
  }

  async init(_seedDemoFiles = false): Promise<void> {
    await fsp.mkdir(this.dataDir, { recursive: true });

    const hadConfig = fs.existsSync(this.configPath);
    if (hadConfig) {
      try {
        const raw = await fsp.readFile(this.configPath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<AppConfig> & { pin?: string };
        const { pin: _legacyPin, ...rest } = parsed;
        this.config = {
          ...this.config,
          ...rest,
        };
      } catch {
        // Recover gracefully from corrupted config without throwing
        await this.saveConfig();
      }
    } else {
      await this.saveConfig();
    }

    await fsp.mkdir(this.config.masukDir, { recursive: true });
    await fsp.mkdir(this.config.keluarDir, { recursive: true });

    if (fs.existsSync(this.historyPath)) {
      try {
        const rawHistory = await fsp.readFile(this.historyPath, 'utf-8');
        const parsedHistory = JSON.parse(rawHistory) as TransferRecord[];
        if (Array.isArray(parsedHistory)) {
          // Any interrupted active transfer from a previous crash becomes failed
          this.history = parsedHistory.map((item) =>
            item.status === 'active'
              ? { ...item, status: 'failed', errorMessage: 'Transfer terhenti sebelum selesai.' }
              : item
          );
        }
      } catch {
        this.history = [];
      }
    }

    // Clean up stale .part files on startup
    await this.cleanupStalePartFiles(this.config.masukDir);
    await this.cleanupStalePartFiles(this.config.keluarDir);

    if (this.bindLanServer && this.serverRunning) {
      await this.startLanListener();
    }
  }

  private async cleanupStalePartFiles(dir: string): Promise<void> {
    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() && entry.name.endsWith('.part')) {
          await fsp.unlink(path.join(dir, entry.name)).catch(() => {});
        }
      }
    } catch {
      // Ignore if directory does not exist yet
    }
  }

  private async saveConfig(): Promise<void> {
    await fsp.writeFile(this.configPath, JSON.stringify(this.config, null, 2), 'utf-8');
  }

  private async saveHistory(): Promise<void> {
    // Keep up to 500 recent records on disk
    const trimmed = this.history.slice(0, 500);
    await fsp.writeFile(this.historyPath, JSON.stringify(trimmed, null, 2), 'utf-8');
  }

  private broadcastState(): void {
    if (this.sseClients.size === 0) return;
    void this.getSnapshot().then((snapshot) => {
      const payload = `data: ${JSON.stringify(snapshot)}\n\n`;
      for (const client of this.sseClients) {
        try {
          client.write(payload);
        } catch {
          this.sseClients.delete(client);
        }
      }
    });
  }

  private async listFolderFiles(dir: string, folder: TransferDirection): Promise<FileEntry[]> {
    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      const results: FileEntry[] = [];
      for (const entry of entries) {
        if (!entry.isFile() || entry.name.endsWith('.part') || entry.name.startsWith('.')) {
          continue;
        }
        const fullPath = path.join(dir, entry.name);
        try {
          const stat = await fsp.stat(fullPath);
          results.push({
            name: entry.name,
            sizeBytes: stat.size,
            modifiedAt: stat.mtime.toISOString(),
            category: categorizeFilename(entry.name),
            folder,
          });
        } catch {
          // Skip transient file errors
        }
      }
      results.sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
      return results;
    } catch {
      return [];
    }
  }

  async getSnapshot() {
    const localIp = detectLocalLanIp();
    const masukFiles = await this.listFolderFiles(this.config.masukDir, 'Masuk');
    const keluarFiles = await this.listFolderFiles(this.config.keluarDir, 'Keluar');
    const pockets: PocketSummary[] = computePockets(masukFiles);

    const currentConn: ConnectionSnapshot = {
      ip: localIp,
      port: this.config.port,
    };

    return {
      config: this.config,
      serverRunning: this.serverRunning,
      serverError: this.serverError,
      localIp,
      connectionChanged: hasConnectionChanged(currentConn, this.config.baselineSnapshot),
      pockets,
      history: this.history,
      masukFiles,
      keluarFiles,
      lastUpload: this.lastUpload,
    };
  }

  async startLanListener(): Promise<{ ok: boolean; error?: string }> {
    if (this.lanHttpServer) {
      this.serverRunning = true;
      this.serverError = null;
      this.broadcastState();
      return { ok: true };
    }

    const app = express();
    app.disable('x-powered-by');
    app.use(this.createTransferEndpointsRouter());

    if (!this.bindLanServer) {
      this.serverRunning = true;
      this.serverError = null;
      this.broadcastState();
      return { ok: true };
    }

    return new Promise((resolve) => {
      const srv = http.createServer(app);
      srv.requestTimeout = 0; // Allow huge multi-minute video transfers
      srv.headersTimeout = 60_000;

      const onError = (err: NodeJS.ErrnoException) => {
        const msg =
          err.code === 'EADDRINUSE'
            ? `Port ${this.config.port} sedang digunakan aplikasi lain. Ganti port di Pengaturan.`
            : err.code === 'EACCES'
            ? `Izin ditolak untuk membuka port ${this.config.port}. Gunakan port di atas 1024.`
            : `Gagal menjalankan server di port ${this.config.port}: ${err.message}`;
        this.serverRunning = false;
        this.serverError = msg;
        this.lanHttpServer = null;
        this.broadcastState();
        resolve({ ok: false, error: msg });
      };

      srv.once('error', onError);
      srv.listen(this.config.port, '0.0.0.0', () => {
        srv.removeListener('error', onError);
        srv.on('error', (runtimeErr) => {
          this.serverError = `Error server jaringan: ${runtimeErr.message}`;
          this.broadcastState();
        });
        this.lanHttpServer = srv;
        this.serverRunning = true;
        this.serverError = null;
        this.broadcastState();
        resolve({ ok: true });
      });
    });
  }

  async stopLanListener(): Promise<void> {
    this.serverRunning = false;
    if (this.lanHttpServer) {
      const srv = this.lanHttpServer;
      this.lanHttpServer = null;
      await new Promise<void>((resolve) => {
        srv.close(() => resolve());
      });
    }
    this.broadcastState();
  }

  async close(): Promise<void> {
    for (const client of this.sseClients) {
      try {
        client.end();
      } catch {
        // ignore
      }
    }
    this.sseClients.clear();
    await this.stopLanListener();
  }

  private ensureServerRunning(res: Response): boolean {
    if (!this.serverRunning) {
      res.status(503).json({
        ok: false,
        error: 'Server Pindahin sedang berhenti. Klik tombol Mulai di PC terlebih dahulu.',
      });
      return false;
    }
    return true;
  }

  /**
   * Router containing POST /upload and GET /download for iOS Shortcuts
   */
  createTransferEndpointsRouter(): Router {
    const router = express.Router();

    router.post('/upload', async (req: Request, res: Response) => {
      if (!this.ensureServerRunning(res)) return;

      const contentType = req.headers['content-type'] ?? '';
      if (!contentType.includes('multipart/form-data')) {
        res.status(400).json({
          ok: false,
          error: 'Format request harus multipart/form-data dengan field bernama "file".',
        });
        return;
      }

      try {
        await fsp.mkdir(this.config.masukDir, { recursive: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal mengakses folder Masuk.';
        this.serverError = msg;
        this.broadcastState();
        res.status(500).json({ ok: false, error: msg });
        return;
      }

      const contentLengthHeader = Number(req.headers['content-length'] ?? 0);
      const busboy = Busboy({
        headers: req.headers,
        limits: {
          files: 20,
          fileSize: 20 * 1024 * 1024 * 1024, // 20 GB cap (no 2MB default limit)
        },
      });

      const uploadedResults: Array<{ filename: string; sizeBytes: number; category: string }> = [];
      const activeWrites: Promise<void>[] = [];
      let sawFileField = false;
      let aborted = false;
      let responded = false;

      const sendFailure = (status: number, errorMsg: string) => {
        if (responded) return;
        responded = true;
        res.status(status).json({ ok: false, error: errorMsg });
      };

      const markAborted = () => {
        aborted = true;
      };
      req.on('aborted', markAborted);
      req.on('close', () => {
        if (!req.complete) {
          aborted = true;
          req.unpipe(busboy);
        }
      });

      busboy.on('file', (fieldname, fileStream, info) => {
        if (fieldname !== 'file') {
          fileStream.resume();
          return;
        }
        sawFileField = true;

        const safeOriginal = sanitizeFilename(info.filename || 'file_iphone');
        const recordId = `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const record: TransferRecord = {
          id: recordId,
          filename: safeOriginal,
          sizeBytes: contentLengthHeader > 0 ? contentLengthHeader : 0,
          transferredBytes: 0,
          direction: 'Masuk',
          category: categorizeFilename(safeOriginal),
          status: 'active',
          timestamp: new Date().toISOString(),
        };
        this.history.unshift(record);
        this.broadcastState();

        const work = (async () => {
          const existing = await fsp.readdir(this.config.masukDir).catch(() => []);
          const uniqueName = resolveUniqueFilename(safeOriginal, existing);
          record.filename = uniqueName;
          const partPath = path.join(this.config.masukDir, `.${uniqueName}.${Date.now()}.part`);

          if (aborted) {
            record.status = 'failed';
            record.errorMessage = 'Koneksi terputus sebelum upload selesai.';
            await this.saveHistory().catch(() => {});
            this.broadcastState();
            fileStream.resume();
            throw new Error(record.errorMessage);
          }

          const writeStream = fs.createWriteStream(partPath);
          let bytesReceived = 0;
          let lastBroadcastAt = Date.now();

          await new Promise<void>((resolve, reject) => {
            let settled = false;
            const cleanupAndReject = async (err: Error) => {
              if (settled) return;
              settled = true;
              req.removeListener('aborted', onAbortSignal);
              req.removeListener('close', onCloseSignal);
              fileStream.unpipe(writeStream);
              writeStream.destroy();
              await fsp.unlink(partPath).catch(() => {});
              record.status = 'failed';
              record.errorMessage = err.message;
              await this.saveHistory().catch(() => {});
              this.broadcastState();
              reject(err);
            };

            const onAbortSignal = () => {
              void cleanupAndReject(new Error('Koneksi terputus sebelum upload selesai.'));
            };
            const onCloseSignal = () => {
              if (!req.complete) {
                void cleanupAndReject(new Error('Koneksi terputus sebelum upload selesai.'));
              }
            };

            req.on('aborted', onAbortSignal);
            req.on('close', onCloseSignal);

            fileStream.on('data', (chunk: Buffer) => {
              bytesReceived += chunk.length;
              record.transferredBytes = bytesReceived;
              if (record.sizeBytes < bytesReceived) {
                record.sizeBytes = bytesReceived;
              }
              const now = Date.now();
              if (now - lastBroadcastAt >= 100) {
                lastBroadcastAt = now;
                this.broadcastState();
              }
            });

            fileStream.on('limit', () => {
              void cleanupAndReject(new Error('Ukuran file melewati batas maksimum server.'));
            });

            fileStream.on('error', (err) => {
              void cleanupAndReject(err);
            });

            writeStream.on('error', (err) => {
              void cleanupAndReject(err);
            });

            writeStream.on('finish', async () => {
              if (settled) return;
              if (aborted) {
                await cleanupAndReject(new Error('Upload dibatalkan sebelum selesai.'));
                return;
              }
              settled = true;
              req.removeListener('aborted', onAbortSignal);
              req.removeListener('close', onCloseSignal);
              try {
                // Re-check uniqueness right before final atomic rename in case of concurrent uploads
                const latestExisting = await fsp.readdir(this.config.masukDir).catch((): string[] => []);
                const finalUnique = latestExisting.includes(uniqueName)
                  ? resolveUniqueFilename(safeOriginal, latestExisting)
                  : uniqueName;
                const resolvedFinalPath = path.join(this.config.masukDir, finalUnique);

                await fsp.rename(partPath, resolvedFinalPath);
                record.filename = finalUnique;
                record.sizeBytes = bytesReceived;
                record.transferredBytes = bytesReceived;
                record.status = 'completed';
                record.timestamp = new Date().toISOString();

                this.lastUpload = {
                  id: record.id,
                  filename: finalUnique,
                  sizeBytes: bytesReceived,
                  timestamp: record.timestamp,
                };

                uploadedResults.push({
                  filename: finalUnique,
                  sizeBytes: bytesReceived,
                  category: record.category,
                });

                await this.saveHistory();
                this.broadcastState();
                resolve();
              } catch (renameErr) {
                await fsp.unlink(partPath).catch(() => {});
                record.status = 'failed';
                record.errorMessage = renameErr instanceof Error ? renameErr.message : 'Gagal menyimpan file.';
                await this.saveHistory().catch(() => {});
                this.broadcastState();
                reject(renameErr);
              }
            });

            fileStream.pipe(writeStream);
          });
        })();

        // Prevent unhandledRejection if client disconnects before busboy 'finish' fires
        work.catch(() => {});
        activeWrites.push(work);
      });

      busboy.on('error', (err: Error) => {
        sendFailure(400, `Upload gagal diproses: ${err.message}`);
      });

      busboy.on('finish', async () => {
        try {
          await Promise.all(activeWrites);
          if (!sawFileField) {
            sendFailure(400, 'Field multipart bernama "file" tidak ditemukan pada request.');
            return;
          }
          if (!responded) {
            responded = true;
            res.status(200).json({
              ok: true,
              count: uploadedResults.length,
              files: uploadedResults,
            });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Upload terputus.';
          sendFailure(499, msg);
        }
      });

      req.pipe(busboy);
    });

    router.get('/download', async (_req: Request, res: Response) => {
      if (!this.ensureServerRunning(res)) return;

      const files = await this.listFolderFiles(this.config.keluarDir, 'Keluar');
      if (files.length === 0) {
        res.status(404).json({
          ok: false,
          error: 'Folder Keluar kosong. Tambahkan file lewat tombol "Kirim ke iPhone" di PC terlebih dahulu.',
        });
        return;
      }

      const newest = files[0];
      const filePath = path.join(this.config.keluarDir, newest.name);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({
          ok: false,
          error: 'File terbaru di folder Keluar sudah tidak ditemukan.',
        });
        return;
      }

      const recordId = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const record: TransferRecord = {
        id: recordId,
        filename: newest.name,
        sizeBytes: newest.sizeBytes,
        transferredBytes: 0,
        direction: 'Keluar',
        category: categorizeFilename(newest.name),
        status: 'active',
        timestamp: new Date().toISOString(),
      };
      this.history.unshift(record);
      this.broadcastState();

      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(newest.sizeBytes));
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${encodeURIComponent(newest.name)}"`
      );

      const stream = fs.createReadStream(filePath);
      let sentBytes = 0;
      let lastBroadcast = Date.now();

      stream.on('data', (chunk: string | Buffer) => {
        sentBytes += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length;
        record.transferredBytes = sentBytes;
        const now = Date.now();
        if (now - lastBroadcast > 250) {
          lastBroadcast = now;
          this.broadcastState();
        }
      });

      stream.on('error', async (err) => {
        record.status = 'failed';
        record.errorMessage = err.message;
        await this.saveHistory().catch(() => {});
        this.broadcastState();
        if (!res.headersSent) {
          res.status(500).json({ ok: false, error: `Gagal membaca file: ${err.message}` });
        } else {
          res.destroy();
        }
      });

      res.on('close', async () => {
        if (record.status === 'active' && sentBytes < newest.sizeBytes) {
          stream.destroy();
          record.status = 'failed';
          record.errorMessage = 'Pengunduhan terputus oleh iPhone sebelum selesai.';
          await this.saveHistory().catch(() => {});
          this.broadcastState();
        }
      });

      res.on('finish', async () => {
        record.transferredBytes = newest.sizeBytes;
        record.status = 'completed';
        await this.saveHistory().catch(() => {});
        this.broadcastState();
      });

      stream.pipe(res);
    });

    return router;
  }

  /**
   * Management API router mounted at /api for the desktop/web UI
   */
  createApiRouter(): Router {
    const router = express.Router();

    router.get('/state', async (_req: Request, res: Response) => {
      const snapshot = await this.getSnapshot();
      res.json(snapshot);
    });

    router.get('/events', (req: Request, res: Response) => {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      this.sseClients.add(res);
      void this.getSnapshot().then((snapshot) => {
        res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
      });

      const keepAlive = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          clearInterval(keepAlive);
          this.sseClients.delete(res);
        }
      }, 20_000);

      req.on('close', () => {
        clearInterval(keepAlive);
        this.sseClients.delete(res);
      });
    });

    router.post('/server/start', async (_req: Request, res: Response) => {
      const result = await this.startLanListener();
      if (!result.ok) {
        res.status(500).json({ ok: false, error: result.error });
        return;
      }
      res.json({ ok: true, snapshot: await this.getSnapshot() });
    });

    router.post('/server/stop', async (_req: Request, res: Response) => {
      await this.stopLanListener();
      res.json({ ok: true, snapshot: await this.getSnapshot() });
    });

    router.post('/settings', express.json(), async (req: Request, res: Response) => {
      const body = req.body as Partial<AppConfig>;
      let restartNeeded = false;

      if (typeof body.port === 'number') {
        if (!Number.isInteger(body.port) || body.port < 1024 || body.port > 65535) {
          res.status(400).json({ ok: false, error: 'Port harus berupa angka antara 1024 dan 65535.' });
          return;
        }
        if (body.port !== this.config.port) {
          this.config.port = body.port;
          restartNeeded = true;
        }
      }

      if (typeof body.masukDir === 'string' && body.masukDir.trim()) {
        const resolved = path.resolve(body.masukDir.trim());
        try {
          await fsp.mkdir(resolved, { recursive: true });
          this.config.masukDir = resolved;
        } catch (err) {
          res.status(400).json({
            ok: false,
            error: `Folder Masuk tidak valid atau tidak dapat dibuat: ${err instanceof Error ? err.message : 'Error'}`,
          });
          return;
        }
      }

      if (typeof body.keluarDir === 'string' && body.keluarDir.trim()) {
        const resolved = path.resolve(body.keluarDir.trim());
        try {
          await fsp.mkdir(resolved, { recursive: true });
          this.config.keluarDir = resolved;
        } catch (err) {
          res.status(400).json({
            ok: false,
            error: `Folder Keluar tidak valid atau tidak dapat dibuat: ${err instanceof Error ? err.message : 'Error'}`,
          });
          return;
        }
      }

      if (typeof body.welcomeSeen === 'boolean') {
        this.config.welcomeSeen = body.welcomeSeen;
      }

      if (typeof body.tutorialCompleted === 'boolean') {
        this.config.tutorialCompleted = body.tutorialCompleted;
      }

      await this.saveConfig();

      if (restartNeeded && this.serverRunning) {
        await this.stopLanListener();
        const startRes = await this.startLanListener();
        if (!startRes.ok) {
          res.status(500).json({ ok: false, error: startRes.error, snapshot: await this.getSnapshot() });
          return;
        }
      }

      this.broadcastState();
      res.json({ ok: true, snapshot: await this.getSnapshot() });
    });

    router.post('/baseline/ack', async (_req: Request, res: Response) => {
      this.config.baselineSnapshot = {
        ip: detectLocalLanIp(),
        port: this.config.port,
      };
      await this.saveConfig();
      this.broadcastState();
      res.json({ ok: true, snapshot: await this.getSnapshot() });
    });

    router.post('/firewall/configure', async (_req: Request, res: Response) => {
      this.config.firewallConfigured = true;
      this.config.firewallPort = this.config.port;
      await this.saveConfig();
      this.broadcastState();
      const command = `netsh advfirewall firewall add rule name="Pindahin Port ${this.config.port}" dir=in action=allow protocol=TCP localport=${this.config.port} profile=private`;
      res.json({
        ok: true,
        command,
        note: 'Profil Private dikonfirmasi. Di Windows desktop (Tauri), perintah netsh ini dijalankan otomatis ke Windows Firewall.',
        snapshot: await this.getSnapshot(),
      });
    });

    // PC -> Folder Keluar (Kirim ke iPhone)
    router.post('/keluar/upload', async (req: Request, res: Response) => {
      const contentType = req.headers['content-type'] ?? '';
      if (!contentType.includes('multipart/form-data')) {
        res.status(400).json({ ok: false, error: 'Upload harus multipart/form-data.' });
        return;
      }

      await fsp.mkdir(this.config.keluarDir, { recursive: true });
      const busboy = Busboy({
        headers: req.headers,
        limits: { files: 10, fileSize: 20 * 1024 * 1024 * 1024 },
      });

      const writes: Promise<void>[] = [];
      const saved: string[] = [];

      busboy.on('file', (_fieldname, fileStream, info) => {
        const work = (async () => {
          const existing = await fsp.readdir(this.config.keluarDir).catch(() => []);
          const safe = sanitizeFilename(info.filename || 'file_pc');
          const uniqueName = resolveUniqueFilename(safe, existing);
          const partPath = path.join(this.config.keluarDir, `.${uniqueName}.${Date.now()}.part`);
          const finalPath = path.join(this.config.keluarDir, uniqueName);

          const writeStream = fs.createWriteStream(partPath);
          let bytes = 0;

          await new Promise<void>((resolve, reject) => {
            fileStream.on('data', (chunk: Buffer) => {
              bytes += chunk.length;
            });
            fileStream.on('error', reject);
            writeStream.on('error', reject);
            writeStream.on('finish', async () => {
              try {
                await fsp.rename(partPath, finalPath);
                saved.push(uniqueName);
                this.history.unshift({
                  id: `pc-out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  filename: uniqueName,
                  sizeBytes: bytes,
                  transferredBytes: bytes,
                  direction: 'Keluar',
                  category: categorizeFilename(uniqueName),
                  status: 'completed',
                  timestamp: new Date().toISOString(),
                });
                await this.saveHistory();
                resolve();
              } catch (err) {
                await fsp.unlink(partPath).catch(() => {});
                reject(err);
              }
            });
            fileStream.pipe(writeStream);
          });
        })();
        writes.push(work);
      });

      busboy.on('finish', async () => {
        try {
          await Promise.all(writes);
          this.broadcastState();
          res.json({ ok: true, files: saved, snapshot: await this.getSnapshot() });
        } catch (err) {
          res.status(500).json({
            ok: false,
            error: err instanceof Error ? err.message : 'Gagal menyalin file ke folder Keluar.',
          });
        }
      });

      req.pipe(busboy);
    });

    router.get('/folders/:folder/file/:name', async (req: Request, res: Response) => {
      const folderParam = req.params.folder;
      const rawName = String(req.params.name || '');
      const baseDir =
        folderParam === 'masuk'
          ? this.config.masukDir
          : folderParam === 'keluar'
          ? this.config.keluarDir
          : null;

      if (!baseDir) {
        res.status(400).json({ ok: false, error: 'Folder tidak dikenal.' });
        return;
      }

      const safeName = sanitizeFilename(rawName);
      const target = path.resolve(baseDir, safeName);
      if (!target.startsWith(path.resolve(baseDir) + path.sep) || !fs.existsSync(target)) {
        res.status(404).json({ ok: false, error: 'File tidak ditemukan.' });
        return;
      }

      res.download(target, safeName);
    });

    router.delete('/folders/:folder/file/:name', async (req: Request, res: Response) => {
      const folderParam = req.params.folder;
      const rawName = String(req.params.name || '');
      const baseDir =
        folderParam === 'masuk'
          ? this.config.masukDir
          : folderParam === 'keluar'
          ? this.config.keluarDir
          : null;

      if (!baseDir) {
        res.status(400).json({ ok: false, error: 'Folder tidak dikenal.' });
        return;
      }

      const safeName = sanitizeFilename(rawName);
      const target = path.resolve(baseDir, safeName);
      if (!target.startsWith(path.resolve(baseDir) + path.sep) || !fs.existsSync(target)) {
        res.status(404).json({ ok: false, error: 'File tidak ditemukan.' });
        return;
      }

      await fsp.unlink(target);
      this.broadcastState();
      res.json({ ok: true, snapshot: await this.getSnapshot() });
    });

    return router;
  }
}
