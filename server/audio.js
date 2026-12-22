const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { AUDIO_DIR, TMP_DIR, COOKIES_FILE, YTDLP_BIN, FFMPEG_BIN } = require('./config');
const { writeCookiesFile } = require('./cookies');

const locks = new Map();
const ANSI_RE = /\x1B\[[0-?]*[ -/]*[@-~]/g;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DIRECT_AUDIO_HOSTS = [
  'tiktokcdn.com',
  'tiktokcdn-us.com',
  'tiktokcdn-eu.com',
  'tiktok.com',
  'tiktokv.com',
  'ttwstatic.com',
  'byteoversea.com',
  'ibytedtos.com',
  'muscdn.com',
];

function stripAnsi(text) {
  return String(text || '').replace(ANSI_RE, '');
}

function safeTrackId(id) {
  const value = String(id || '');
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(value) || value.includes('..')) {
    throw new Error('Ungültige Track-ID.');
  }
  return value;
}

function audioPath(id) {
  return path.join(AUDIO_DIR, `${safeTrackId(id)}.mp3`);
}

function hasAudio(id) {
  try {
    const file = audioPath(id);
    return fs.existsSync(file) && fs.statSync(file).size > 0;
  } catch (_) {
    return false;
  }
}

function cleanupTmp(id) {
  try {
    for (const name of fs.readdirSync(TMP_DIR)) {
      if (name.startsWith(`${id}.`)) {
        try {
          fs.unlinkSync(path.join(TMP_DIR, name));
        } catch (_) {
          // ignore
        }
      }
    }
  } catch (_) {
    // ignore
  }
}

function summarizeYtDlpError(output, exitCode) {
  const lines = stripAnsi(output)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const errorLines = lines.filter((line) => /error/i.test(line));
  const chosen = (errorLines.length ? errorLines : lines.slice(-4)).slice(-4).join(' | ');
  if (chosen) return chosen.slice(0, 600);
  return `yt-dlp endete mit Code ${exitCode}`;
}

function isAllowedDirectUrl(raw) {
  try {
    const url = new URL(String(raw));
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    const host = url.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.includes(':') || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
    return DIRECT_AUDIO_HOSTS.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  } catch (_) {
    return false;
  }
}

function summarizeFfmpegError(output, exitCode) {
  const lines = stripAnsi(output)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const chosen = lines.slice(-3).join(' | ');
  return chosen ? chosen.slice(0, 400) : `ffmpeg endete mit Code ${exitCode}`;
}

function runFfmpeg(args, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    let stderr = '';
    let settled = false;
    let child;

    try {
      child = spawn(FFMPEG_BIN, args, { windowsHide: true });
    } catch (err) {
      reject(err);
      return;
    }

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch (_) { /* ignore */ }
      reject(new Error('Zeitüberschreitung beim direkten Audio-Download.'));
    }, timeoutMs);

    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-4000);
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(summarizeFfmpegError(stderr, code)));
    });
  });
}

// The web API item contains a signed audio URL (music.playUrl). When it is
// still valid, ffmpeg can turn it into MP3 directly without yt-dlp.
async function tryDirectAudio(track, id, target) {
  if (!isAllowedDirectUrl(track.playUrl)) return false;
  const produced = path.join(TMP_DIR, `${id}.direct.mp3`);
  try {
    if (fs.existsSync(produced)) fs.unlinkSync(produced);
  } catch (_) {
    // ignore
  }

  const args = [
    '-hide_banner',
    '-nostdin',
    '-loglevel', 'error',
    '-y',
    '-user_agent', BROWSER_UA,
    '-headers', 'Referer: https://www.tiktok.com/\r\n',
    '-i', track.playUrl,
    '-vn',
    '-c:a', 'libmp3lame',
    '-b:a', '192k',
    produced,
  ];

  try {
    await runFfmpeg(args, 25000);
    if (!fs.existsSync(produced) || fs.statSync(produced).size === 0) return false;
    try {
      if (fs.existsSync(target)) fs.unlinkSync(target);
    } catch (_) {
      // ignore
    }
    fs.renameSync(produced, target);
    return true;
  } catch (_) {
    try {
      if (fs.existsSync(produced)) fs.unlinkSync(produced);
    } catch (_) {
      // ignore
    }
    return false;
  }
}

function runYtDlp(args, timeoutMs = 240000) {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let child;

    try {
      child = spawn(YTDLP_BIN, args, { windowsHide: true });
    } catch (err) {
      reject(err);
      return;
    }

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch (_) { /* ignore */ }
      reject(new Error('Zeitüberschreitung beim Audio-Download. Bitte erneut versuchen.'));
    }, timeoutMs);

    const append = (current, chunk) => {
      const next = current + chunk.toString('utf8');
      return next.length > 20000 ? next.slice(-20000) : next;
    };

    child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk); });
    child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk); });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err.code === 'ENOENT') {
        reject(new Error('yt-dlp wurde nicht gefunden. Bitte installieren (z. B. "pip install -U yt-dlp") oder YTDLP_PATH setzen.'));
      } else {
        reject(new Error(`yt-dlp konnte nicht gestartet werden: ${err.message}`));
      }
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(summarizeYtDlpError(stderr || stdout, code)));
      }
    });
  });
}

function ensureAudio(track, cookies) {
  if (!track || !track.id) return Promise.reject(new Error('Track fehlt.'));
  const id = safeTrackId(track.id);
  const target = audioPath(id);

  if (fs.existsSync(target) && fs.statSync(target).size > 0) {
    return Promise.resolve(target);
  }
  if (locks.has(id)) return locks.get(id);

  const task = (async () => {
    fs.mkdirSync(TMP_DIR, { recursive: true });
    fs.mkdirSync(AUDIO_DIR, { recursive: true });
    writeCookiesFile(cookies || []);
    cleanupTmp(id);

    if (await tryDirectAudio(track, id, target)) {
      cleanupTmp(id);
      return target;
    }

    const outputTemplate = path.join(TMP_DIR, `${id}.%(ext)s`);
    const args = [
      '--ignore-config',
      '--no-playlist',
      '--no-progress',
      '--newline',
      '--no-mtime',
      '--cookies', COOKIES_FILE,
      '--add-header', 'Referer: https://www.tiktok.com/',
      '--add-header', 'Accept-Language: en-US,en;q=0.9,de;q=0.8',
      '-f', 'bestaudio/best',
      '-x',
      '--audio-format', 'mp3',
      '--audio-quality', '0',
      '-o', outputTemplate,
      track.url,
    ];

    await runYtDlp(args);

    const produced = path.join(TMP_DIR, `${id}.mp3`);
    if (!fs.existsSync(produced) || fs.statSync(produced).size === 0) {
      throw new Error('yt-dlp hat keine MP3-Datei erzeugt.');
    }
    try {
      if (fs.existsSync(target)) fs.unlinkSync(target);
    } catch (_) {
      // ignore
    }
    fs.renameSync(produced, target);
    cleanupTmp(id);
    return target;
  })().finally(() => {
    locks.delete(id);
    cleanupTmp(id);
  });

  locks.set(id, task);
  return task;
}

module.exports = { ensureAudio, hasAudio, audioPath, isAllowedDirectUrl };
