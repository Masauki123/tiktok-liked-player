const fs = require('fs');
const config = require('./config');
const { normalizeItem, normalizeUsername } = require('./tiktok');

const LAUNCH_ARGS = [
  '--disable-blink-features=AutomationControlled',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-dev-shm-usage',
  '--disable-gpu',
];

const VIEWPORT = { width: 1440, height: 900 };

// TikTok signs every /api/*/item_list request in JavaScript. Driving a real
// browser with the user's session lets TikTok sign its own requests and we
// simply read the JSON responses.
const LIKED_ENDPOINTS = [
  '/api/favorite/item_list',
  '/api/like/item_list',
  '/api/user/liked/item_list',
];

const TAB_SELECTORS = [
  '[data-e2e="liked-tab"]',
  '[data-e2e="likes-tab"]',
  '[data-e2e="like-tab"]',
];

const TAB_LABELS = ['Gelikt', 'Likes', 'Gefällt mir', 'Gefällt mir-Angaben'];

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class BrowserUnavailableError extends Error {}

function loadPlaywright() {
  try {
    return require('playwright-core');
  } catch (_) {
    throw new BrowserUnavailableError('Playwright ist nicht installiert. Bitte "npm install" ausführen.');
  }
}

function resolveExecutable() {
  const fromEnv = process.env.PLAYWRIGHT_CHROMIUM_PATH
    || process.env.CHROMIUM_PATH
    || process.env.BROWSER_EXECUTABLE_PATH;
  if (fromEnv) return fromEnv;

  const candidates = [];
  if (process.platform === 'win32') {
    candidates.push(
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    candidates.push(
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/snap/bin/chromium',
    );
  }

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch (_) {
      // ignore
    }
  }
  return '';
}

async function launchBrowser({ headless = true, extraArgs = [] } = {}) {
  const { chromium } = loadPlaywright();
  const args = [...LAUNCH_ARGS, ...extraArgs];
  if (process.platform === 'linux') args.push('--no-sandbox');

  const attempts = [];
  const executablePath = resolveExecutable();
  if (executablePath) attempts.push({ executablePath });
  if (process.platform === 'win32') {
    attempts.push({ channel: 'msedge' });
    attempts.push({ channel: 'chrome' });
  }
  attempts.push({});

  let lastError = null;
  for (const options of attempts) {
    try {
      return await chromium.launch({ headless, args, ...options });
    } catch (err) {
      lastError = err;
    }
  }
  throw new BrowserUnavailableError(
    `Kein Chromium/Edge/Chrome verfügbar (${lastError ? lastError.message.split('\n')[0] : 'unbekannter Fehler'}).`,
  );
}

async function launchPersistentContext({ userDataDir, headless = false, extraArgs = [] } = {}) {
  const { chromium } = loadPlaywright();
  const args = [...LAUNCH_ARGS, ...extraArgs];
  if (process.platform === 'linux') args.push('--no-sandbox');

  const attempts = [];
  const executablePath = resolveExecutable();
  if (executablePath) attempts.push({ executablePath });
  if (process.platform === 'win32') {
    attempts.push({ channel: 'msedge' });
    attempts.push({ channel: 'chrome' });
  }
  attempts.push({});

  let lastError = null;
  for (const options of attempts) {
    try {
      return await chromium.launchPersistentContext(userDataDir, {
        headless,
        args,
        locale: 'de-DE',
        viewport: null,
        ...options,
      });
    } catch (err) {
      lastError = err;
    }
  }
  throw new BrowserUnavailableError(
    `Kein Browser-Fenster startbar (${lastError ? lastError.message.split('\n')[0] : 'unbekannter Fehler'}).`,
  );
}

function toPlaywrightCookies(cookies) {
  const out = [];
  for (const cookie of cookies || []) {
    if (!cookie || !cookie.name || cookie.value == null) continue;
    const expires = Number(cookie.expires) > 0 ? Number(cookie.expires) : -1;
    out.push({
      name: String(cookie.name),
      value: String(cookie.value),
      domain: cookie.domain || '.tiktok.com',
      path: cookie.path || '/',
      secure: Boolean(cookie.secure),
      httpOnly: Boolean(cookie.httpOnly),
      expires,
    });
  }
  return out;
}

function isLikedEndpoint(url) {
  let pathname;
  try {
    pathname = new URL(String(url)).pathname.replace(/\/+$/, '');
  } catch (_) {
    return false;
  }
  return LIKED_ENDPOINTS.some((suffix) => pathname.endsWith(suffix));
}

function extractItems(data) {
  if (Array.isArray(data?.itemList)) return data.itemList;
  if (Array.isArray(data?.item_list)) return data.item_list;
  return [];
}

function isEnabled() {
  return config.BROWSER_FETCH !== 'off';
}

function sleep(ms) {
  return delay(ms);
}

async function waitFor(check, timeoutMs, intervalMs = 400) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return true;
    await sleep(intervalMs);
  }
  return Boolean(check());
}

async function fireTabSelector(page, selector) {
  try {
    return await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      el.scrollIntoView({ block: 'center' });
      el.click();
      return true;
    }, selector);
  } catch (_) {
    return false;
  }
}

async function waitForAnySelector(page, selectors, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const found = await page.evaluate((list) => {
        for (const selector of list) {
          if (document.querySelector(selector)) return selector;
        }
        return '';
      }, selectors);
      if (found) return found;
    } catch (_) {
      // page still loading
    }
    await sleep(400);
  }
  return '';
}

async function fireTabByLabel(page, label) {
  try {
    return await page.evaluate((text) => {
      const nodes = Array.from(document.querySelectorAll('[role=tab], [data-e2e$="-tab"], p'));
      const hit = nodes.find((node) => {
        const value = (node.innerText || '').trim();
        return value === text || value.startsWith(text);
      });
      if (!hit) return false;
      hit.scrollIntoView({ block: 'center' });
      hit.click();
      return true;
    }, label);
  } catch (_) {
    return false;
  }
}

async function openLikesTab(page, username, hasEndpointHit, timeoutMs) {
  const firstSelector = await waitForAnySelector(page, TAB_SELECTORS, 6000);
  if (firstSelector) {
    if (await fireTabSelector(page, firstSelector) && await waitFor(hasEndpointHit, 10000)) return true;
    for (const selector of TAB_SELECTORS.filter((s) => s !== firstSelector)) {
      const fired = await fireTabSelector(page, selector);
      if (fired && await waitFor(hasEndpointHit, 10000)) return true;
    }
  }
  for (const label of TAB_LABELS) {
    let fired = false;
    try {
      fired = await fireTabByLabel(page, label);
    } catch (_) {
      fired = false;
    }
    if (fired && await waitFor(hasEndpointHit, 8000)) return true;
  }
  try {
    await page.goto(`https://www.tiktok.com/@${encodeURIComponent(username)}?showTab=like`, {
      waitUntil: 'domcontentloaded',
      timeout: timeoutMs,
    });
    await sleep(3000);
    if (await waitFor(hasEndpointHit, 8000)) return true;
  } catch (_) {
    // ignore URL fallback failure
  }
  return false;
}

async function fetchLikedItems({
  username,
  cookies = [],
  maxTracks = 1000,
  timeoutMs = 45000,
  headless,
} = {}) {
  const cleanName = normalizeUsername(username);
  if (!cleanName) throw new Error('Ungültiger TikTok-Username für den Browser-Abruf.');

  const browser = await launchBrowser({
    headless: headless != null ? Boolean(headless) : config.BROWSER_HEADLESS,
  });

  let context;
  try {
    context = await browser.newContext({
      locale: 'en-US',
      viewport: VIEWPORT,
      extraHTTPHeaders: { 'Accept-Language': 'en-US,en;q=0.9,de;q=0.8' },
    });
    await context.addInitScript("Object.defineProperty(navigator, 'webdriver', {get: () => undefined});");
    const pwCookies = toPlaywrightCookies(cookies);
    if (pwCookies.length) await context.addCookies(pwCookies);

    const page = await context.newPage();

    const tracks = [];
    const seen = new Set();
    let endpointHit = false;

    page.on('response', async (response) => {
      try {
        if (!isLikedEndpoint(response.url())) return;
        if (response.status() !== 200) return;
        const data = await response.json();
        endpointHit = true;
        for (const item of extractItems(data)) {
          const track = normalizeItem(item);
          if (!track || seen.has(track.id)) continue;
          seen.add(track.id);
          tracks.push(track);
          if (tracks.length >= maxTracks) break;
        }
      } catch (_) {
        // response body was not JSON / page navigated away
      }
    });

    await page.goto(`https://www.tiktok.com/@${encodeURIComponent(cleanName)}`, {
      waitUntil: 'domcontentloaded',
      timeout: timeoutMs,
    });
    await sleep(4500);

    if (/\/login/i.test(page.url())) {
      throw new Error('TikTok leitet auf die Login-Seite um. Deine Cookies sind vermutlich abgelaufen – bitte neu einloggen und Cookies erneut exportieren.');
    }

    const opened = await openLikesTab(page, cleanName, () => endpointHit, timeoutMs);
    if (!opened && !endpointHit) {
      // Keep whatever was captured; if nothing came in, the caller decides
      // whether this counts as "no likes" or an error.
      await sleep(1500);
    } else {
      await sleep(2000);
    }

    const maxScrolls = Math.max(10, Math.min(140, Math.ceil(maxTracks / 6) + 10));
    let stagnant = 0;
    for (let i = 0; i < maxScrolls && tracks.length < maxTracks; i += 1) {
      const before = tracks.length;
      try {
        await page.mouse.move(720, 520);
        await page.mouse.wheel(0, 2600);
        await page.evaluate(() => window.scrollBy(0, document.body.scrollHeight));
      } catch (_) {
        // scrolling can fail while TikTok re-renders
      }
      await sleep(700 + Math.floor(Math.random() * 500));
      if (tracks.length === before) {
        stagnant += 1;
        if (stagnant >= 3) break;
      } else {
        stagnant = 0;
      }
    }

    return tracks;
  } finally {
    try {
      if (context) await context.close();
    } catch (_) {
      // ignore
    }
    try {
      await browser.close();
    } catch (_) {
      // ignore
    }
  }
}

module.exports = {
  BrowserUnavailableError,
  fetchLikedItems,
  isEnabled,
  isLikedEndpoint,
  toPlaywrightCookies,
  extractItems,
  resolveExecutable,
  launchBrowser,
  launchPersistentContext,
  __internal: { loadPlaywright, openLikesTab, fireTabSelector, fireTabByLabel, waitFor, waitForAnySelector },
};
