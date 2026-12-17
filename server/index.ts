import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { ARTWORK_DIR, AVATAR_DIR, IS_PROD, MUSIC_DIR, PORT, ROOT, VERSION, ensureStorageDirs, getLanUrls } from './config';
import { closeDb, initDb } from './db';
import { seedDemoLibrary } from './demoMusic';
import { LanDiscovery } from './discovery';
import { RoomHub } from './realtime';
import { createApiRouter } from './routes';

ensureStorageDirs();
initDb();
const seeded = seedDemoLibrary();
if (seeded > 0) console.log(`[demo] Generated ${seeded} starter tracks in the local library.`);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '3mb' }));

// Security headers. Local-first means no third-party requests are needed at runtime.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  if (IS_PROD) {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self' ws: wss:; worker-src 'self' blob:; frame-ancestors 'self'",
    );
  }
  next();
});

// Media files are stored locally and streamed with HTTP Range support (Express static).
app.use('/media/music', express.static(MUSIC_DIR, { fallthrough: false, maxAge: 0, acceptRanges: true }));
app.use('/media/artwork', express.static(ARTWORK_DIR, { fallthrough: false, maxAge: '7d' }));
app.use('/media/avatars', express.static(AVATAR_DIR, { fallthrough: false, maxAge: '7d' }));

const server = http.createServer(app);
const hub = new RoomHub(server);
const discovery = new LanDiscovery();
app.use('/api', createApiRouter(hub, discovery));

if (IS_PROD) {
  const distDir = path.join(ROOT, 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false, maxAge: '1h' }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/media') || req.path === '/ws') return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    console.warn('[server] dist/ is missing. Run `npm run build` first, or use `npm run dev`.');
  }
}

// API 404 for unknown routes.
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (error instanceof multer.MulterError) {
    const messages: Record<string, string> = {
      LIMIT_FILE_SIZE: 'A file is larger than the 300 MB limit.',
      LIMIT_FILE_COUNT: 'Too many files in one import. Import up to 60 songs at a time.',
      LIMIT_UNEXPECTED_FILE: 'Unexpected file upload field.',
    };
    res.status(400).json({ error: messages[error.code] || `Upload error: ${error.message}` });
    return;
  }
  if (error instanceof SyntaxError && 'body' in (error as object)) {
    res.status(400).json({ error: 'Invalid JSON body.' });
    return;
  }
  const message = error instanceof Error ? error.message : 'Unexpected server error.';
  if (/Unsupported audio format/i.test(message)) {
    res.status(400).json({ error: message });
    return;
  }
  if (/ENOENT/i.test(message)) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  console.error('[api] Unhandled error:', error);
  res.status(500).json({ error: 'Unexpected server error. Check the server log.' });
});

server.listen(PORT, '0.0.0.0', () => {
  discovery.start(PORT);
  const lan = getLanUrls(PORT);
  console.log(`\n  SyncUp v${VERSION} — local-first music & DJ server`);
  console.log(`  Local:   http://localhost:${PORT}`);
  for (const url of lan) console.log(`  Network: ${url}`);
  console.log(`  Mode:    ${IS_PROD ? 'production (serving built app)' : 'development API (use Vite on :5173)'}`);
  console.log('  Hosting note: keep this device awake and running while a room is live.\n');
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[server] ${signal} received, shutting down…`);
  discovery.stop();
  hub.close();
  server.close(() => {
    closeDb();
    process.exit(0);
  });
  setTimeout(() => {
    closeDb();
    process.exit(0);
  }, 2500).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
