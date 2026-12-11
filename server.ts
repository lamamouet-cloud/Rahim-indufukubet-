import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { initDatabase } from './server/db.ts';
import { seedRestoredAccountsAndMatches } from './server/services/seedData.ts';
import { initAutonomousVirtualEngine } from './server/services/autonomousVirtualEngine.ts';
import { initLiveMatchEngine } from './server/services/liveMatchEngine.ts';
import { aiRouter } from './server/routes/ai.ts';
import { arcadeRouter } from './server/routes/arcade.ts';
import { authAndProfileRouter } from './server/routes/authAndProfile.ts';
import { casinoRouter } from './server/routes/casino.ts';
import { communityAndAdsRouter } from './server/routes/communityAndAds.ts';
import { financeRouter } from './server/routes/finance.ts';
import { footballAndAdminRouter } from './server/routes/footballAndAdmin.ts';
import { gamesAndSocialRouter } from './server/routes/gamesAndSocial.ts';
import { ensureCloudSqlRestored } from './server/services/accountRestore.ts';
import { initWebSocketServer } from './server/ws.ts';

async function startServer() {
  initDatabase();
  seedRestoredAccountsAndMatches();
  initAutonomousVirtualEngine();
  initLiveMatchEngine();


  const app = express();
  app.set('trust proxy', true);
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody =
          buf.toString('utf8');
      },
    })
  );

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'indufuku-v3' });
  });

  app.use('/api', async (req, _res, next) => {
    if (req.path === '/health') {
      next();
      return;
    }
    await Promise.race([
      ensureCloudSqlRestored(),
      new Promise((resolve) => setTimeout(resolve, 10000)),
    ]);
    next();
  });

  app.use('/api', authAndProfileRouter);
  app.use('/api', financeRouter);
  app.use('/api', gamesAndSocialRouter);
  app.use('/api', casinoRouter);
  app.use('/api', footballAndAdminRouter);
  app.use('/api', communityAndAdsRouter);
  app.use('/api', arcadeRouter);
  app.use('/api', aiRouter);

  const isProd = process.env.NODE_ENV === 'production';
  let servedViaVite = false;

  if (!isProd) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
      servedViaVite = true;
    } catch {
      servedViaVite = false;
    }
  }

  if (!servedViaVite) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  initWebSocketServer(server);

  const port = Number(process.env.PORT || 3000);
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use.`);
      process.exit(1);
    } else {
      throw err;
    }
  });
  server.listen(port, '0.0.0.0', () => {
    console.log(`INDUFUKU V3.0 server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
