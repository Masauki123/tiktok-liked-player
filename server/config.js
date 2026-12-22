const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const AUDIO_DIR = path.join(DATA_DIR, 'audio');
const COVER_DIR = path.join(DATA_DIR, 'covers');
const TMP_DIR = path.join(DATA_DIR, 'tmp');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const COOKIES_FILE = path.join(DATA_DIR, 'cookies.txt');

function resolveBinary(name) {
  if (!name) return name;
  if (name.includes('/') || name.includes('\\') || path.isAbsolute(name)) return name;

  const pathEnv = process.env.PATH || '';
  const exts = process.platform === 'win32'
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : [''];

  for (const rawDir of pathEnv.split(path.delimiter)) {
    const dir = rawDir.replace(/^"|"$/g, '');
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
      } catch (_) {
        // ignore unreadable PATH entries
      }
    }
  }
  return name;
}

function intFromEnv(name, fallback, min, max) {
  const parsed = Number.parseInt(process.env[name] || '', 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

for (const dir of [DATA_DIR, AUDIO_DIR, COVER_DIR, TMP_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

module.exports = {
  ROOT,
  PUBLIC_DIR: path.join(ROOT, 'public'),
  DATA_DIR,
  AUDIO_DIR,
  COVER_DIR,
  TMP_DIR,
  STATE_FILE,
  COOKIES_FILE,
  PORT: intFromEnv('PORT', 3000, 1, 65535),
  HOST: process.env.HOST || '0.0.0.0',
  MAX_LIKES: intFromEnv('MAX_LIKES', 1000, 1, 5000),
  APP_PASSWORD: process.env.APP_PASSWORD || '',
  AUTO_USERNAME: process.env.TIKTOK_USERNAME || '',
  AUTO_COOKIES: process.env.TIKTOK_COOKIES || '',
  TIKTOK_CLIENT_KEY: process.env.TIKTOK_CLIENT_KEY || '',
  TIKTOK_CLIENT_SECRET: process.env.TIKTOK_CLIENT_SECRET || '',
  TIKTOK_REDIRECT_URI: process.env.TIKTOK_REDIRECT_URI || '',
  TIKTOK_SCOPES: (process.env.TIKTOK_SCOPES || 'user.info.basic').replace(/\s+/g, ''),
  YTDLP_BIN: resolveBinary(process.env.YTDLP_PATH || 'yt-dlp'),
  FFMPEG_BIN: resolveBinary(process.env.FFMPEG_PATH || 'ffmpeg'),
  BROWSER_FETCH: (() => {
    const raw = String(process.env.BROWSER_FETCH || 'auto').trim().toLowerCase();
    if (['0', 'false', 'off', 'no'].includes(raw)) return 'off';
    if (['always', 'browser', 'force'].includes(raw)) return 'always';
    return 'auto';
  })(),
  BROWSER_HEADLESS: !['0', 'false', 'off', 'no'].includes(String(process.env.BROWSER_HEADLESS ?? '1').trim().toLowerCase()),
};
