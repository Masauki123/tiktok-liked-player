const path = require('path');
const config = require('./config');
const browser = require('./browser');
const service = require('./service');

const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const CONSENT_TEXTS = ['Alle akzeptieren', 'Accept all', 'Alles accepteren', 'Tout accepter', 'Accetta tutto'];

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let job = idleJob();

function idleJob() {
  return {
    state: 'idle',
    message: '',
    username: '',
    count: 0,
    startedAt: null,
    finishedAt: null,
  };
}

function isLocalhostRequest(req) {
  const address = String(req.socket?.remoteAddress || '');
  const loopback = address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
  const host = String(req.hostname || '').toLowerCase();
  const localHost = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  return loopback && localHost;
}

function isAvailable(req) {
  if (req && !isLocalhostRequest(req)) return false;
  if (String(process.env.RENDER || '').toLowerCase() === 'true') return false;
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return false;
  return true;
}

function isActive() {
  return ['starting', 'waiting', 'connecting'].includes(job.state);
}

function getStatus(req) {
  return {
    available: isAvailable(req),
    state: job.state,
    message: job.message,
    username: job.username || '',
    count: job.count || 0,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
}

function setJob(patch) {
  job = { ...job, ...patch };
}

function resetJob() {
  if (isActive()) return;
  job = idleJob();
}

function openLoginWindow(req) {
  if (!isAvailable(req)) {
    throw new service.AppError(
      501,
      'Der Login im Browser-Fenster funktioniert nur, wenn der Server lokal auf deinem PC läuft. Auf einem Server (z. B. Render) füge stattdessen deine Cookies ein.',
    );
  }
  if (isActive()) return getStatus();

  job = {
    state: 'starting',
    message: 'Login-Fenster wird geöffnet …',
    username: '',
    count: 0,
    startedAt: Date.now(),
    finishedAt: null,
  };
  void runLoginJob();
  return getStatus();
}

async function clickConsent(page) {
  try {
    return await page.evaluate((texts) => {
      const nodes = Array.from(document.querySelectorAll('button, [role="button"]'));
      const hit = nodes.find((node) => {
        const text = (node.innerText || '').trim();
        return texts.some((label) => text === label);
      });
      if (!hit) return false;
      hit.click();
      return true;
    }, CONSENT_TEXTS);
  } catch (_) {
    return false;
  }
}

function collectTiktokCookies(allCookies) {
  return (allCookies || [])
    .filter((cookie) => /(^|\.)tiktok\.com$/i.test(cookie.domain))
    .map((cookie) => ({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path,
      secure: cookie.secure,
      httpOnly: cookie.httpOnly,
      expires: Number(cookie.expires) > 0 ? Number(cookie.expires) : 0,
    }));
}

async function detectUsername(page) {
  const fromLinks = async () => {
    try {
      return await page.evaluate(() => {
        const counts = {};
        for (const link of document.querySelectorAll('a[href^="/@"]')) {
          const match = /^\/@([A-Za-z0-9._-]+)/.exec(link.getAttribute('href') || '');
          if (match) counts[match[1]] = (counts[match[1]] || 0) + 1;
        }
        const entries = Object.entries(counts);
        if (!entries.length) return '';
        entries.sort((a, b) => b[1] - a[1]);
        return entries[0][0];
      });
    } catch (_) {
      return '';
    }
  };

  let username = await fromLinks();
  if (username) return username;

  try {
    await page.goto('https://www.tiktok.com/foryou', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await delay(3000);
  } catch (_) {
    // ignore
  }
  username = await fromLinks();
  if (username) return username;

  try {
    return await page.evaluate(async () => {
      const res = await fetch('https://www.tiktok.com/passport/web/account/info/?aid=1988', {
        credentials: 'include',
        headers: { Accept: 'application/json, text/plain, */*' },
      });
      const json = await res.json();
      const data = json?.data || {};
      return String(data.username || data.uniqueId || data.user?.uniqueId || data.user?.username || '');
    });
  } catch (_) {
    return '';
  }
}

async function runLoginJob() {
  let context = null;
  try {
    const userDataDir = path.join(config.DATA_DIR, 'browser_profile_login');
    context = await browser.launchPersistentContext({
      userDataDir,
      headless: false,
      extraArgs: ['--start-maximized'],
    });
    await context.addInitScript("Object.defineProperty(navigator, 'webdriver', {get: () => undefined});");

    let closed = false;
    context.on('close', () => { closed = true; });
    const page = context.pages()[0] || await context.newPage();

    await page.goto('https://www.tiktok.com/', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await delay(2500);
    if (await clickConsent(page)) await delay(1000);
    try {
      await page.mouse.move(720, 520);
      await page.mouse.wheel(0, 1200);
      await delay(800);
    } catch (_) {
      // ignore
    }

    await page.goto('https://www.tiktok.com/login', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await delay(1500);

    setJob({
      state: 'waiting',
      message: 'Bitte im geöffneten Fenster bei TikTok einloggen (Passwort oder QR-Code). Das Fenster danach nicht schließen.',
    });

    const deadline = Date.now() + LOGIN_TIMEOUT_MS;
    let hasSession = false;
    while (!closed && Date.now() < deadline) {
      try {
        const cookies = await context.cookies('https://www.tiktok.com');
        hasSession = cookies.some((cookie) => (
          ['sessionid', 'sessionid_ss', 'sid_tt'].includes(cookie.name.toLowerCase()) && cookie.value
        ));
      } catch (_) {
        hasSession = false;
      }
      if (hasSession) break;
      await delay(1500);
    }

    if (closed) throw new Error('Das Login-Fenster wurde geschlossen, bevor der Login abgeschlossen war.');
    if (!hasSession) throw new Error('Zeitüberschreitung: Es wurde kein Login bei TikTok erkannt.');

    setJob({ state: 'connecting', message: 'Login erkannt – Likes werden geladen …' });
    await delay(2000);

    const username = await detectUsername(page);
    const tiktokCookies = collectTiktokCookies(await context.cookies());

    if (!username) {
      throw new Error('Login erfolgreich, aber der Username konnte nicht automatisch erkannt werden. Schließe das Fenster und füge die Cookies stattdessen manuell ein.');
    }

    try {
      await context.close();
    } catch (_) {
      // ignore
    }
    context = null;

    const result = await service.connectAccount({
      username,
      cookiesInput: JSON.stringify(tiktokCookies),
    });
    job = {
      ...job,
      state: 'done',
      message: `Verbunden als @${result.username} – ${result.count} Likes geladen.`,
      username: result.username,
      count: result.count,
      finishedAt: Date.now(),
    };
  } catch (err) {
    job = {
      ...job,
      state: 'error',
      message: err.message || 'Login fehlgeschlagen.',
      finishedAt: Date.now(),
    };
    console.warn('[login] Login-Fenster fehlgeschlagen:', err.message);
  } finally {
    if (context) {
      try {
        await context.close();
      } catch (_) {
        // ignore
      }
    }
  }
}

module.exports = {
  isAvailable,
  isActive,
  getStatus,
  openLoginWindow,
  resetJob,
  detectUsername,
  collectTiktokCookies,
  __internal: { detectUsername, clickConsent, collectTiktokCookies },
};
