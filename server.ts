import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { apiRouter } from './src/server/routes.ts';
import { runFullRugbyDataSync } from './src/server/rugbyDataSync.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  app.use('/api', apiRouter);

  const isProd = process.env['NODE_ENV'] === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env['PORT'] || 3000);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Ruckline server listening on http://0.0.0.0:${PORT}`);
  });

  // Schedule automated daily rugbydata + RSS/ESPN sync (24h interval; no startup DB probe)
  const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;
  setInterval(() => {
    runFullRugbyDataSync(null, 'full_daily').catch((err) => {
      console.error('Scheduled daily sync failed:', err);
    });
  }, TWENTY_FOUR_HOURS).unref();
}

startServer().catch((err) => {
  console.error('Failed to start Ruckline server:', err);
  process.exit(1);
});
