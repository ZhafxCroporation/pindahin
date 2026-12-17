import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { createServer as createViteServer } from 'vite';
import { TransferEngine } from './src/server/transferCore';

async function startAppServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);

  const engine = new TransferEngine({
    defaultPort: 8765,
    seedDemoFiles: false,
    bindLanServer: true,
  });

  await engine.init(false);

  // Mount management API and transfer endpoints on port 3000 preview server
  app.use('/api', engine.createApiRouter());
  app.use('/', engine.createTransferEndpointsRouter());

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve('dist/index.html'));
  if (isProd) {
    app.use(express.static(path.resolve('dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve('dist/index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = 3000;
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Pindahin server running on http://0.0.0.0:${port}`);
  });
  server.requestTimeout = 0;
}

startAppServer().catch((err) => {
  console.error('Failed to start Pindahin server:', err);
  process.exit(1);
});
