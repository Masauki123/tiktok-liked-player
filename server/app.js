const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');
const config = require('./config');
const store = require('./store');
const service = require('./service');
const audio = require('./audio');
const tiktok = require('./tiktok');

const AUTH_COOKIE = 'ttplayer_auth';

function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  app.use(express.json({ limit: '2mb' }));

  const authToken = config.APP_PASSWORD
    ? crypto.createHash('sha256').update(`ttplayer-auth:${config.APP_PASSWORD}`).digest('hex')
    : '';

  function safeEqual(a, b) {
    const bufA = Buffer.from(String(a));
    const bufB = Buffer.from(String(b));
    return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
  }

  function readCookie(req, name) {
    const header = req.headers.cookie || '';
    for (const part of header.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      if (part.slice(0, idx).trim() === name) {
        try {
          return decodeURIComponent(part.slice(idx + 1).trim());
        } catch (_) {
          return part.slice(idx + 1).trim();
        }
      }
    }
    return '';
  }

  function isAuthorized(req) {
    if (!config.APP_PASSWORD) return true;
    const headerPass = req.get('x-app-password');
    if (headerPass && safeEqual(headerPass, config.APP_PASSWORD)) return true;
    const cookieToken = readCookie(req, AUTH_COOKIE);
    if (cookieToken && safeEqual(cookieToken, authToken)) return true;
    return false;
  }

  app.get('/healthz', (req, res) => {
    res.json({ ok: true });
  });

  app.use('/api', (req, res, next) => {
    if (req.method === 'POST' && req.path === '/auth') return next();
    if (isAuthorized(req)) return next();
    return res.status(401).json({ error: 'auth_required', passwordRequired: true });
  });

  app.post('/api/auth', (req, res) => {
    if (!config.APP_PASSWORD) return res.json({ ok: true });
    const password = String(req.body?.password || '');
    if (!safeEqual(password, config.APP_PASSWORD)) {
      return res.status(401).json({ error: 'Falsches Passwort.' });
    }
    res.cookie(AUTH_COOKIE, authToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: Boolean(req.secure),
      maxAge: 30 * 24 * 60 * 60 * 1000,
      path: '/',
    });
    return res.json({ ok: true });
  });

  let toolCache = null;
  let toolCacheAt = 0;
  function getToolInfo() {
    const now = Date.now();
    if (toolCache && now - toolCacheAt < 60_000) return toolCache;
    let ytdlpVersion = null;
    try {
      const yt = spawnSync(config.YTDLP_BIN, ['--version'], { encoding: 'utf8', timeout: 6000, windowsHide: true });
      if (yt.status === 0) ytdlpVersion = String(yt.stdout || '').trim().split(/\r?\n/)[0] || 'ok';
    } catch (_) {
      ytdlpVersion = null;
    }
    let ffmpegAvailable = false;
    try {
      const ff = spawnSync(config.FFMPEG_BIN, ['-version'], { encoding: 'utf8', timeout: 6000, windowsHide: true });
      ffmpegAvailable = ff.status === 0;
    } catch (_) {
      ffmpegAvailable = false;
    }
    toolCache = { ytdlp: ytdlpVersion, ffmpeg: ffmpegAvailable };
    toolCacheAt = now;
    return toolCache;
  }

  const asyncRoute = (handler) => (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };

  app.get('/api/status', (req, res) => {
    const state = store.loadState();
    const tools = getToolInfo();
    res.json({
      connected: Boolean(state.connectedAt && state.username),
      username: state.username || '',
      trackCount: Array.isArray(state.tracks) ? state.tracks.length : 0,
      lastSync: state.lastSync || null,
      maxLikes: config.MAX_LIKES,
      passwordRequired: Boolean(config.APP_PASSWORD),
      autoConnecting: service.isAutoConnectPending(),
      tools,
    });
  });

  app.post('/api/connect', asyncRoute(async (req, res) => {
    const result = await service.connectAccount({
      username: req.body?.username,
      cookiesInput: req.body?.cookies,
    });
    res.json(result);
  }));

  app.post('/api/sync', asyncRoute(async (req, res) => {
    const result = await service.syncAccount();
    res.json(result);
  }));

  app.post('/api/disconnect', (req, res) => {
    res.json(service.resetConnection());
  });

  app.get('/api/tracks', (req, res) => {
    const state = store.loadState();
    res.json({
      connected: Boolean(state.connectedAt && state.username),
      username: state.username || '',
      lastSync: state.lastSync || null,
      tracks: service.publicTracks(),
    });
  });

  app.get('/api/tracks/:id/cover', asyncRoute(async (req, res) => {
    const state = store.loadState();
    const track = (state.tracks || []).find((item) => item.id === req.params.id);
    if (!track) throw new service.AppError(404, 'Track nicht gefunden.');
    let cover;
    try {
      cover = await tiktok.getCover(track);
    } catch (err) {
      throw new service.AppError(404, err.message || 'Cover nicht verfügbar.');
    }
    res.setHeader('Content-Type', cover.contentType);
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.sendFile(cover.file);
  }));

  app.get('/api/tracks/:id/audio', asyncRoute(async (req, res) => {
    const state = store.loadState();
    const track = (state.tracks || []).find((item) => item.id === req.params.id);
    if (!track) throw new service.AppError(404, 'Track nicht gefunden.');

    let file;
    try {
      file = await audio.ensureAudio(track, state.cookies || []);
    } catch (err) {
      let message = String(err.message || 'Audio konnte nicht erzeugt werden.');
      if (/cookies|login|sign in|expired|session|private/i.test(message)) {
        message += ' Tipp: Verbinde dich neu – deine Cookies sind möglicherweise abgelaufen.';
      } else if (/yt-dlp/i.test(message)) {
        message += ' Tipp: Prüfe die Server-Installation (yt-dlp).';
      } else if (/ffmpeg/i.test(message)) {
        message += ' Tipp: Prüfe die Server-Installation (ffmpeg).';
      }
      throw new service.AppError(502, message);
    }

    if (res.writableEnded || req.destroyed) return;
    res.sendFile(file, {
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'private, max-age=86400',
      },
    });
  }));

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'API-Endpunkt nicht gefunden.' });
  });

  app.use(express.static(config.PUBLIC_DIR, { etag: true, maxAge: 0 }));
  app.get('*', (req, res) => {
    res.sendFile(path.join(config.PUBLIC_DIR, 'index.html'));
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Die Anfrage ist zu groß (maximal 2 MB).' });
    }
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({ error: 'Ungültige JSON-Anfrage.' });
    }
    const status = Number(err?.status) >= 400 && Number(err?.status) < 600 ? Number(err.status) : 500;
    if (status >= 500) console.error('[server]', err);
    return res.status(status).json({ error: err.message || 'Interner Serverfehler.' });
  });

  return app;
}

module.exports = { createApp };
