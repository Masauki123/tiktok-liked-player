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
const oauth = require('./oauth');
const login = require('./login');
const qr = require('./qr');

const AUTH_COOKIE = 'ttplayer_auth';
const OAUTH_STATE_COOKIE = 'ttplayer_oauth_state';
const OAUTH_STATE_PATH = '/api/oauth/tiktok';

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

  const asyncRoute = (handler) => (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };

  function oauthResultUrl(params) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value == null || value === '') continue;
      query.set(key, String(value).slice(0, 300));
    }
    return `/?${query.toString()}`;
  }

  app.use('/api', (req, res, next) => {
    const isAuthRoute = req.method === 'POST' && req.path === '/auth';
    const isOAuthBrowserRoute = req.method === 'GET'
      && (req.path === '/oauth/tiktok/start' || req.path === '/oauth/tiktok/callback');
    if (isAuthRoute || isOAuthBrowserRoute) return next();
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

  app.get('/api/oauth/tiktok/start', (req, res) => {
    if (!oauth.isConfigured()) {
      return res.redirect(302, oauthResultUrl({
        oauth: 'error',
        message: 'Offizieller TikTok-Login ist nicht konfiguriert. Bitte TIKTOK_CLIENT_KEY und TIKTOK_CLIENT_SECRET setzen.',
      }));
    }
    const state = crypto.randomBytes(24).toString('hex');
    res.cookie(OAUTH_STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: 'lax',
      secure: Boolean(req.secure),
      maxAge: 10 * 60 * 1000,
      path: OAUTH_STATE_PATH,
    });
    return res.redirect(302, oauth.buildAuthorizeUrl({
      redirectUri: oauth.getRedirectUri(req),
      state,
    }));
  });

  app.get('/api/oauth/tiktok/callback', asyncRoute(async (req, res) => {
    const stateFromCookie = readCookie(req, OAUTH_STATE_COOKIE);
    res.clearCookie(OAUTH_STATE_COOKIE, { path: OAUTH_STATE_PATH });

    const errorParam = req.query.error_description || req.query.error;
    if (errorParam) {
      return res.redirect(302, oauthResultUrl({ oauth: 'error', message: String(errorParam) }));
    }
    if (!oauth.isConfigured()) {
      return res.redirect(302, oauthResultUrl({ oauth: 'error', message: 'Offizieller TikTok-Login ist nicht konfiguriert.' }));
    }

    const stateFromQuery = String(req.query.state || '');
    if (!stateFromQuery || !stateFromCookie || !safeEqual(stateFromQuery, stateFromCookie)) {
      return res.redirect(302, oauthResultUrl({ oauth: 'error', message: 'Login-State ungültig oder abgelaufen. Bitte erneut versuchen.' }));
    }

    const code = String(req.query.code || '');
    if (!code) {
      return res.redirect(302, oauthResultUrl({ oauth: 'error', message: 'TikTok hat keinen Autorisierungscode geliefert.' }));
    }

    try {
      const oauthData = await oauth.connectWithCode({ code, redirectUri: oauth.getRedirectUri(req) });
      const current = store.loadState();
      store.saveState({ ...current, oauth: oauthData });
      return res.redirect(302, oauthResultUrl({ oauth: 'success' }));
    } catch (err) {
      console.warn('[oauth] Login fehlgeschlagen:', err.message);
      return res.redirect(302, oauthResultUrl({ oauth: 'error', message: err.message || 'TikTok-Login fehlgeschlagen.' }));
    }
  }));

  app.post('/api/oauth/tiktok/disconnect', (req, res) => {
    const current = store.loadState();
    store.saveState({ ...current, oauth: null });
    res.json({ ok: true });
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
      oauth: oauth.getStatus(req, state.oauth),
      loginWindowAvailable: login.isAvailable(req),
      login: login.getStatus(req),
      qrLogin: qr.getStatus(),
    });
  });

  app.post('/api/connect', asyncRoute(async (req, res) => {
    const result = await service.connectAccount({
      username: req.body?.username,
      cookiesInput: req.body?.cookies,
    });
    res.json(result);
  }));

  app.post('/api/login/browser', (req, res) => {
    if (qr.isActive()) {
      throw new service.AppError(409, 'Es läuft bereits ein QR-Login. Bitte schließe ihn zuerst ab.');
    }
    res.json(login.openLoginWindow(req));
  });

  app.get('/api/login/browser/status', (req, res) => {
    res.json(login.getStatus(req));
  });

  app.post('/api/login/qr/start', (req, res) => {
    res.json(qr.start());
  });

  app.get('/api/login/qr/status', (req, res) => {
    res.json(qr.getStatus());
  });

  app.get('/api/login/qr/image', (req, res) => {
    const image = qr.getImage();
    if (!image) throw new service.AppError(404, 'Kein QR-Code aktiv.');
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.send(image);
  });

  app.post('/api/login/qr/cancel', (req, res) => {
    res.json(qr.cancel());
  });

  app.post('/api/sync', asyncRoute(async (req, res) => {
    const result = await service.syncAccount();
    res.json(result);
  }));

  app.post('/api/disconnect', (req, res) => {
    login.resetJob();
    qr.resetJob();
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
    if (status >= 500 && status !== 501) console.error('[server]', err);
    return res.status(status).json({ error: err.message || 'Interner Serverfehler.' });
  });

  return app;
}

module.exports = { createApp };
