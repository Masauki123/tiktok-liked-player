const browser = require('./browser');
const login = require('./login');
const service = require('./service');

const QR_TIMEOUT_MS = 4 * 60 * 1000;
const QR_PAGE_URL = 'https://www.tiktok.com/login/qrcode';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BLOCK_MARKERS = ['maximum number of attempts', 'too many attempts', 'maximum number of logins', 'zu viele versuche', 'höchstanzahl'];

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class CancelError extends Error {}

let job = idleJob();
let qrImage = null;
let cancelRequested = false;
let activeContext = null;

function idleJob() {
  return {
    state: 'idle',
    message: '',
    username: '',
    count: 0,
    qrVersion: 0,
    startedAt: null,
    finishedAt: null,
  };
}

function isAvailable() {
  return !['off', '0', 'false', 'no'].includes(String(process.env.QR_LOGIN || 'auto').trim().toLowerCase());
}

function isActive() {
  return ['starting', 'qr', 'connecting'].includes(job.state);
}

function getStatus() {
  return {
    available: isAvailable(),
    state: job.state,
    message: job.message,
    username: job.username || '',
    count: job.count || 0,
    qrVersion: job.qrVersion || 0,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
}

function getImage() {
  return qrImage;
}

function setJob(patch) {
  job = { ...job, ...patch };
}

function resetJob() {
  if (isActive()) return;
  job = idleJob();
  qrImage = null;
}

function start() {
  if (!isAvailable()) {
    throw new service.AppError(501, 'QR-Login ist auf diesem Server deaktiviert.');
  }
  if (login.isActive()) {
    throw new service.AppError(409, 'Es läuft bereits ein Login-Fenster. Bitte schließe es zuerst ab.');
  }
  if (isActive()) return getStatus();

  qrImage = null;
  cancelRequested = false;
  job = {
    state: 'starting',
    message: 'QR-Code wird geladen …',
    username: '',
    count: 0,
    qrVersion: 0,
    startedAt: Date.now(),
    finishedAt: null,
  };
  void runQrJob();
  return getStatus();
}

function cancel() {
  if (!isActive()) return getStatus();
  if (job.state === 'connecting') {
    setJob({ message: 'Likes werden bereits geladen – einen Moment noch …' });
    return getStatus();
  }
  cancelRequested = true;
  setJob({ message: 'QR-Login wird abgebrochen …' });
  try {
    if (activeContext) activeContext.close().catch(() => {});
  } catch (_) {
    // ignore
  }
  return getStatus();
}

async function readCanvasDataUrl(page) {
  try {
    const dataUrl = await page.evaluate(() => {
      try {
        const canvases = Array.from(document.querySelectorAll('canvas'));
        const canvas = canvases.find((item) => item.width >= 100 && item.height >= 100) || canvases[0];
        if (!canvas) return '';
        const url = canvas.toDataURL('image/png');
        return url.length > 1000 ? url : '';
      } catch (_) {
        return '';
      }
    });
    return typeof dataUrl === 'string' && dataUrl.startsWith('data:image/png;base64,') ? dataUrl : '';
  } catch (_) {
    return '';
  }
}

function dataUrlToBuffer(dataUrl) {
  return Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
}

async function readBodyText(page) {
  try {
    return String(await page.innerText('body')).slice(0, 5000);
  } catch (_) {
    return '';
  }
}

function hasSessionCookie(cookies) {
  return (cookies || []).some((cookie) => (
    ['sessionid', 'sessionid_ss', 'sid_tt'].includes(String(cookie.name).toLowerCase()) && cookie.value
  ));
}

async function runQrJob() {
  let browserInstance = null;
  let context = null;
  let page = null;

  try {
    browserInstance = await browser.launchBrowser({ headless: true });
    if (cancelRequested) throw new CancelError();

    context = await browserInstance.newContext({
      locale: 'de-DE',
      userAgent: BROWSER_UA,
      viewport: { width: 1280, height: 900 },
      extraHTTPHeaders: { 'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8' },
    });
    activeContext = context;
    await context.addInitScript("Object.defineProperty(navigator, 'webdriver', {get: () => undefined});");

    let closed = false;
    context.on('close', () => { closed = true; });
    page = await context.newPage();

    await page.goto(QR_PAGE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    if (cancelRequested) throw new CancelError();

    let dataUrl = '';
    const canvasDeadline = Date.now() + 25000;
    while (!closed && !cancelRequested && !dataUrl && Date.now() < canvasDeadline) {
      dataUrl = await readCanvasDataUrl(page);
      if (!dataUrl) await delay(700);
    }

    if (cancelRequested) throw new CancelError();
    if (!dataUrl) {
      const body = (await readBodyText(page)).toLowerCase();
      if (BLOCK_MARKERS.some((marker) => body.includes(marker))) {
        throw new Error('TikTok blockiert den Login auf diesem Server gerade („zu viele Versuche“). Bitte später erneut versuchen.');
      }
      throw new Error('TikTok hat keinen QR-Code angezeigt. Bitte erneut versuchen oder die Cookies einfügen.');
    }

    qrImage = dataUrlToBuffer(dataUrl);
    setJob({
      state: 'qr',
      qrVersion: (job.qrVersion || 0) + 1,
      message: 'Scanne den QR-Code mit der TikTok-App und bestätige den Login.',
    });

    const deadline = Date.now() + QR_TIMEOUT_MS;
    let lastDataUrl = dataUrl;
    let lastCanvasAt = Date.now();
    let sessionDetected = false;

    while (!closed && !cancelRequested && Date.now() < deadline) {
      let cookies = [];
      try {
        cookies = await context.cookies();
      } catch (_) {
        cookies = [];
      }
      if (hasSessionCookie(cookies)) {
        sessionDetected = true;
        break;
      }

      const currentDataUrl = await readCanvasDataUrl(page);
      if (currentDataUrl && currentDataUrl !== lastDataUrl) {
        lastDataUrl = currentDataUrl;
        qrImage = dataUrlToBuffer(currentDataUrl);
        setJob({
          qrVersion: (job.qrVersion || 0) + 1,
          message: 'QR-Code wurde aktualisiert – bitte den neuen Code scannen.',
        });
        lastCanvasAt = Date.now();
      } else if (!currentDataUrl && Date.now() - lastCanvasAt > 12000) {
        try {
          await page.goto(QR_PAGE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
          lastCanvasAt = Date.now();
        } catch (_) {
          // try again on next loop
        }
      }

      await delay(1500);
    }

    if (cancelRequested) throw new CancelError();
    if (closed) throw new Error('Die QR-Login-Sitzung wurde geschlossen.');
    if (!sessionDetected) throw new Error('Der QR-Login ist abgelaufen. Bitte erneut versuchen.');

    setJob({ state: 'connecting', message: 'Login bestätigt – Account wird verbunden und Likes werden geladen …' });
    await delay(2000);

    const username = await login.detectUsername(page);
    const tiktokCookies = login.collectTiktokCookies(await context.cookies());
    if (!username) {
      throw new Error('Login bestätigt, aber der Username konnte nicht erkannt werden. Bitte erneut versuchen.');
    }

    try {
      await context.close();
    } catch (_) {
      // ignore
    }
    context = null;
    try {
      await browserInstance.close();
    } catch (_) {
      // ignore
    }
    browserInstance = null;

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
    if (cancelRequested || err instanceof CancelError) {
      job = idleJob();
    } else {
      job = {
        ...job,
        state: 'error',
        message: err.message || 'QR-Login fehlgeschlagen.',
        finishedAt: Date.now(),
      };
      console.warn('[qr-login]', err.message);
    }
  } finally {
    activeContext = null;
    qrImage = null;
    if (context) {
      try { await context.close(); } catch (_) { /* ignore */ }
    }
    if (browserInstance) {
      try { await browserInstance.close(); } catch (_) { /* ignore */ }
    }
  }
}

module.exports = {
  isAvailable,
  isActive,
  getStatus,
  getImage,
  start,
  cancel,
  resetJob,
  __internal: { readCanvasDataUrl, dataUrlToBuffer, hasSessionCookie },
};
