const fs = require('fs');
const config = require('./config');
const store = require('./store');
const cookiesUtil = require('./cookies');
const tiktok = require('./tiktok');
const browser = require('./browser');

class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

let autoConnectPending = false;

function setAutoConnectPending(value) {
  autoConnectPending = Boolean(value);
}

function isAutoConnectPending() {
  return autoConnectPending;
}

function normalizeEnvCookies(raw) {
  let text = String(raw || '').trim();
  if (text.includes('\\n') && !text.includes('\n')) text = text.replace(/\\n/g, '\n');
  if (text.includes('\\t') && !text.includes('\t')) text = text.replace(/\\t/g, '\t');
  return text;
}

async function fetchLikedTracks({ secUid, username, cookieHeader, cookies, maxTracks }) {
  const preferBrowser = config.BROWSER_FETCH === 'always';
  const browserEnabled = browser.isEnabled();
  const errors = [];

  const runHttp = () => tiktok.fetchLikedItems({ secUid, username, cookieHeader, maxTracks });
  const runBrowser = () => browser.fetchLikedItems({ username, cookies, maxTracks });

  if (preferBrowser && browserEnabled) {
    try {
      const tracks = await runBrowser();
      if (tracks.length) return { tracks, source: 'browser' };
    } catch (err) {
      errors.push(`Browser: ${err.message}`);
    }
    try {
      const tracks = await runHttp();
      return { tracks, source: 'http' };
    } catch (err) {
      errors.push(`HTTP: ${err.message}`);
    }
  } else {
    let httpTracks = null;
    try {
      httpTracks = await runHttp();
      if (httpTracks.length) return { tracks: httpTracks, source: 'http' };
    } catch (err) {
      errors.push(`HTTP: ${err.message}`);
    }
    if (browserEnabled) {
      try {
        const tracks = await runBrowser();
        return { tracks, source: 'browser' };
      } catch (err) {
        errors.push(`Browser: ${err.message}`);
      }
    }
    if (httpTracks !== null) return { tracks: httpTracks, source: 'http' };
  }

  throw new Error(errors.length ? errors.join(' | ') : 'Likes konnten nicht geladen werden.');
}

async function connectAccount({ username, cookiesInput }) {
  const cleanName = tiktok.normalizeUsername(username);
  if (!cleanName) {
    throw new AppError(400, 'Bitte gib deinen TikTok-Username ein (z. B. @deinname).');
  }
  const rawCookies = String(cookiesInput || '').trim();
  if (!rawCookies) {
    throw new AppError(400, 'Bitte füge deine TikTok-Cookies ein.');
  }

  let parsed;
  try {
    parsed = cookiesUtil.parseCookieInput(rawCookies);
  } catch (err) {
    throw new AppError(400, err.message);
  }

  const baseHeader = cookiesUtil.toCookieHeader(parsed);
  const session = await tiktok.checkAccountSession(baseHeader);
  if (session.ok === false) {
    throw new AppError(400, 'Deine TikTok-Session ist abgelaufen oder ungültig. Bitte logge dich neu bei TikTok ein und exportiere die Cookies erneut.');
  }

  let profile;
  try {
    profile = await tiktok.resolveSecUid(cleanName, baseHeader);
  } catch (err) {
    throw new AppError(400, err.message);
  }

  const requestHeader = cookiesUtil.appendCookies(baseHeader, profile.extraCookies || []);
  const browserCookies = cookiesUtil.mergeCookies(parsed, profile.extraCookies || []);
  let tracks;
  let source = 'http';
  try {
    const result = await fetchLikedTracks({
      secUid: profile.secUid,
      username: profile.uniqueId || cleanName,
      cookieHeader: requestHeader,
      cookies: browserCookies,
      maxTracks: config.MAX_LIKES,
    });
    tracks = result.tracks;
    source = result.source;
  } catch (err) {
    throw new AppError(502, `Mit TikTok verbunden, aber die Likes konnten nicht geladen werden: ${err.message}`);
  }

  const now = new Date().toISOString();
  const state = {
    username: profile.uniqueId || cleanName,
    secUid: profile.secUid,
    cookies: parsed,
    connectedAt: now,
    lastSync: now,
    tracks,
  };
  store.saveState(state);
  try {
    cookiesUtil.writeCookiesFile(parsed);
  } catch (err) {
    console.warn('[service] cookies.txt konnte nicht geschrieben werden:', err.message);
  }

  let warning = '';
  if (!tracks.length) {
    warning = 'Keine gelikten Videos gefunden. Prüfe, ob du in TikTok Likes gesetzt hast und ob die Cookies wirklich von deinem eingeloggten Account stammen.';
  }

  return { ok: true, username: state.username, count: tracks.length, warning, source };
}

async function syncAccount() {
  const state = store.loadState();
  if (!state.connectedAt || !Array.isArray(state.cookies) || !state.cookies.length) {
    throw new AppError(400, 'Du bist nicht verbunden.');
  }

  const baseHeader = cookiesUtil.toCookieHeader(state.cookies);
  let secUid = state.secUid;
  let username = state.username;
  let extraCookies = [];

  try {
    const profile = await tiktok.resolveSecUid(state.username, baseHeader);
    secUid = profile.secUid || secUid;
    username = profile.uniqueId || username;
    extraCookies = profile.extraCookies || [];
  } catch (err) {
    if (!secUid) throw new AppError(502, err.message);
  }

  const requestHeader = cookiesUtil.appendCookies(baseHeader, extraCookies);
  const browserCookies = cookiesUtil.mergeCookies(state.cookies, extraCookies);
  let tracks;
  let source = 'http';
  try {
    const result = await fetchLikedTracks({
      secUid,
      username,
      cookieHeader: requestHeader,
      cookies: browserCookies,
      maxTracks: config.MAX_LIKES,
    });
    tracks = result.tracks;
    source = result.source;
  } catch (err) {
    throw new AppError(502, err.message);
  }

  const nextState = {
    ...state,
    username,
    secUid,
    tracks,
    lastSync: new Date().toISOString(),
  };
  store.saveState(nextState);
  return { ok: true, count: tracks.length, username, source };
}

function resetConnection() {
  store.resetState();
  try {
    fs.unlinkSync(config.COOKIES_FILE);
  } catch (_) {
    // ignore
  }
  return { ok: true };
}

function publicTracks() {
  const state = store.loadState();
  const audio = require('./audio');
  return (state.tracks || []).map((track) => {
    const { playUrl, ...rest } = track;
    void playUrl;
    return {
      ...rest,
      cached: audio.hasAudio(track.id),
      coverUrl: `/api/tracks/${encodeURIComponent(track.id)}/cover`,
    };
  });
}

module.exports = {
  AppError,
  fetchLikedTracks,
  connectAccount,
  syncAccount,
  resetConnection,
  publicTracks,
  setAutoConnectPending,
  isAutoConnectPending,
  normalizeEnvCookies,
};
