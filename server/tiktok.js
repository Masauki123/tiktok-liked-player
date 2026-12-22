const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { COVER_DIR } = require('./config');
const { appendCookies } = require('./cookies');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HOME = 'https://www.tiktok.com/';

function normalizeUsername(input) {
  let value = String(input ?? '').trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value) || /tiktok\.com\//i.test(value)) {
    const match = value.match(/@([\w.-]+)/);
    if (match) value = match[1];
  }
  value = value.replace(/^@+/, '').trim();
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(value)) return '';
  return value;
}

function randomDeviceId() {
  const base = 7_250_000_000_000_000_000n;
  const span = 75_000_000_000_000_000n;
  const random = BigInt(Math.floor(Math.random() * 1_000_000_000_000_000)) * 100n;
  return (base + (random % span)).toString();
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function httpFetch(url, {
  cookieHeader = '',
  referer = HOME,
  timeout = 20000,
  headers = {},
  redirect = 'follow',
} = {}) {
  const finalHeaders = {
    'User-Agent': UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9,de;q=0.8',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
    ...(referer ? { Referer: referer } : {}),
    ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    ...headers,
  };
  return fetch(url, {
    method: 'GET',
    headers: finalHeaders,
    redirect,
    signal: AbortSignal.timeout(timeout),
  });
}

function extractUniversalData(html) {
  const match = String(html || '').match(
    /<script[^>]*\bid=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i,
  );
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]);
    return parsed?.__DEFAULT_SCOPE__ || null;
  } catch (_) {
    return null;
  }
}

function extractAttrById(html, id, attr) {
  const tagMatch = String(html || '').match(new RegExp(`<[^>]*\\bid=["']${id}["'][^>]*>`, 'i'));
  if (!tagMatch) return null;
  const attrMatch = tagMatch[0].match(new RegExp(`\\b${attr}=["']([^"']+)["']`, 'i'));
  return attrMatch ? attrMatch[1] : null;
}

function solveChallenge(html) {
  const cs = extractAttrById(html, 'cs', 'class');
  if (!cs) return null;

  let challenge;
  try {
    challenge = JSON.parse(Buffer.from(cs, 'base64').toString('utf8'));
  } catch (_) {
    return null;
  }
  const expectedB64 = challenge?.v?.c;
  const baseB64 = challenge?.v?.a;
  if (!expectedB64 || !baseB64) return null;

  try {
    const expected = Buffer.from(expectedB64, 'base64');
    const base = crypto.createHash('sha256').update(Buffer.from(baseB64, 'base64'));
    let nonce = -1;
    for (let i = 0; i <= 1_000_000; i += 1) {
      const hash = base.copy();
      hash.update(String(i));
      if (crypto.timingSafeEqual(hash.digest(), expected)) {
        nonce = i;
        break;
      }
    }
    if (nonce < 0) return null;

    challenge.d = Buffer.from(String(nonce)).toString('base64');
    const wciName = extractAttrById(html, 'wci', 'class');
    if (!wciName) return null;
    const extras = [{
      name: wciName,
      value: Buffer.from(JSON.stringify(challenge)).toString('base64'),
    }];
    const rciName = extractAttrById(html, 'rci', 'class');
    const rciValue = extractAttrById(html, 'rs', 'class');
    if (rciName && rciValue) extras.push({ name: rciName, value: rciValue });
    return extras;
  } catch (_) {
    return null;
  }
}

async function checkAccountSession(cookieHeader) {
  try {
    const res = await httpFetch('https://www.tiktok.com/passport/web/account/info/?aid=1988', {
      cookieHeader,
      referer: HOME,
      timeout: 15000,
      headers: { Accept: 'application/json, text/plain, */*' },
    });
    if (!res.ok) return { ok: null };
    const text = await res.text();
    if (!text.trim()) return { ok: null };
    let json;
    try {
      json = JSON.parse(text);
    } catch (_) {
      return { ok: null };
    }
    const data = json?.data || {};
    const message = String(json?.message || '').toLowerCase();
    const errorName = String(data?.name || '').toLowerCase();
    const errorCode = Number(data?.error_code ?? 0);
    if (message === 'error' || errorName.includes('session_expired') || (errorCode && errorCode !== 0)) {
      return { ok: false, message: data?.description || data?.name || 'session expired' };
    }
    return { ok: true, data };
  } catch (_) {
    return { ok: null };
  }
}

async function resolveSecUid(usernameInput, cookieHeader) {
  const username = normalizeUsername(usernameInput);
  if (!username) throw new Error('Ungültiger TikTok-Username. Erlaubt sind Buchstaben, Zahlen, Punkt, Unterstrich und Bindestrich.');

  const profileUrl = `https://www.tiktok.com/@${encodeURIComponent(username)}`;
  let currentHeader = cookieHeader || '';
  let extraCookies = [];

  async function loadProfileHtml(header) {
    try {
      return await httpFetch(profileUrl, { cookieHeader: header, referer: HOME, timeout: 25000 });
    } catch (err) {
      throw new Error(`TikTok konnte nicht erreicht werden (${err.message}).`);
    }
  }

  let res = await loadProfileHtml(currentHeader);
  if (res.url.includes('/login')) {
    throw new Error('TikTok leitet auf die Login-Seite um. Deine Cookies sind vermutlich abgelaufen – bitte neu einloggen und Cookies erneut exportieren.');
  }
  let html = await res.text();
  let scope = extractUniversalData(html);

  if (!scope) {
    const solved = solveChallenge(html);
    if (solved) {
      extraCookies = solved;
      currentHeader = appendCookies(currentHeader, solved);
      res = await loadProfileHtml(currentHeader);
      if (res.url.includes('/login')) {
        throw new Error('TikTok leitet auf die Login-Seite um. Deine Cookies sind vermutlich abgelaufen – bitte neu einloggen und Cookies erneut exportieren.');
      }
      html = await res.text();
      scope = extractUniversalData(html);
    }
  }

  const detail = scope?.['webapp.user-detail'];
  const user = detail?.userInfo?.user;
  if (user?.secUid) {
    return {
      secUid: String(user.secUid),
      uniqueId: String(user.uniqueId || username),
      nickname: String(user.nickname || ''),
      extraCookies,
    };
  }

  const statusCode = Number(detail?.statusCode) || 0;
  if (statusCode === 10221) {
    throw new Error(`Der TikTok-Account @${username} wurde nicht gefunden. Prüfe den Username.`);
  }
  if (statusCode === 10222) {
    throw new Error(`Das Profil @${username} ist privat oder mit deinen Cookies nicht zugänglich.`);
  }

  const regexMatch = html.match(/"secUid"\s*:\s*"(MS4wLjABAAAA[\w-]+)"/) || html.match(/MS4wLjABAAAA[\w-]{20,}/);
  if (regexMatch) {
    const secUid = regexMatch[1] || regexMatch[0];
    return { secUid, uniqueId: username, nickname: '', extraCookies };
  }

  try {
    const apiRes = await httpFetch(
      `https://www.tiktok.com/api/user/detail/?uniqueId=${encodeURIComponent(username)}&aid=1988`,
      { cookieHeader: currentHeader, referer: profileUrl, timeout: 15000, headers: { Accept: 'application/json, text/plain, */*' } },
    );
    if (apiRes.ok) {
      const text = await apiRes.text();
      if (text.trim()) {
        const json = JSON.parse(text);
        const secUid = json?.userInfo?.user?.secUid || json?.data?.user?.secUid || json?.user?.secUid;
        if (secUid) return { secUid: String(secUid), uniqueId: username, nickname: '', extraCookies };
      }
    }
  } catch (_) {
    // ignore fallback failure
  }

  if (!scope && /\bid=["']cs["']/i.test(html)) {
    throw new Error('TikTok hat eine Sicherheitsprüfung (Challenge) angezeigt, die nicht gelöst werden konnte. Bitte versuche es erneut oder exportiere die Cookies neu.');
  }
  throw new Error(`Das Profil @${username} konnte nicht geladen werden. Prüfe Username und Cookies.`);
}

function pickUrl(...values) {
  for (const value of values) {
    if (!value) continue;
    if (typeof value === 'string') {
      if (value.startsWith('http://') || value.startsWith('https://') || value.startsWith('//')) {
        return value.startsWith('//') ? `https:${value}` : value;
      }
    } else if (Array.isArray(value)) {
      const found = pickUrl(...value);
      if (found) return found;
    } else if (typeof value === 'object') {
      const found = pickUrl(value.urlList, value.url_list, value.url, value.UrlList, value.Url);
      if (found) return found;
    }
  }
  return '';
}

function normalizeItem(item) {
  if (!item || item.id == null) return null;
  const id = String(item.id);
  const author = item.author || {};
  const video = item.video || {};
  const music = item.music || {};
  const uniqueId = String(author.uniqueId || author.unique_id || '_').replace(/^@/, '');
  const cover = pickUrl(
    video.originCover,
    video.cover,
    video.thumbnail,
    video.dynamicCover,
    video.coverUrl,
    music.coverLarge,
    music.coverMedium,
    music.coverThumb,
    item.cover,
  );
  const playUrl = pickUrl(music.playUrl);
  const durationRaw = Number(video.duration) || Number(music.duration) || 0;
  const title = String(item.desc || music.title || `TikTok #${id}`).replace(/\s+/g, ' ').trim();

  return {
    id,
    url: `https://www.tiktok.com/@${encodeURIComponent(uniqueId)}/video/${id}`,
    title,
    author: uniqueId,
    authorName: String(author.nickname || uniqueId),
    cover,
    duration: Math.round(durationRaw),
    createTime: Number(item.createTime) || 0,
    musicTitle: String(music.title || ''),
    musicAuthor: String(music.authorName || ''),
    playUrl: /^https?:\/\//i.test(playUrl) ? playUrl : '',
    likeCount: Number(item.stats?.diggCount ?? item.statsV2?.diggCount ?? 0) || 0,
  };
}

async function fetchLikedItems({
  secUid,
  username,
  cookieHeader = '',
  maxTracks = 1000,
  count = 30,
}) {
  if (!secUid) throw new Error('secUid fehlt.');
  const deviceId = randomDeviceId();
  const verifyFp = `verify_${crypto.randomBytes(4).toString('hex').slice(0, 7)}`;
  const referer = `https://www.tiktok.com/@${encodeURIComponent(username || '_')}/liked`;

  const baseParams = {
    aid: '1988',
    app_language: 'en',
    app_name: 'tiktok_web',
    browser_language: 'en-US',
    browser_name: 'Mozilla',
    browser_online: 'true',
    browser_platform: 'Win32',
    browser_version: '5.0 (Windows)',
    channel: 'tiktok_web',
    cookie_enabled: 'true',
    device_id: deviceId,
    device_platform: 'web_pc',
    focus_state: 'true',
    from_page: 'user',
    history_len: '2',
    is_fullscreen: 'false',
    is_page_visible: 'true',
    language: 'en',
    os: 'windows',
    priority_region: '',
    referer: '',
    region: 'US',
    screen_height: '1080',
    screen_width: '1920',
    secUid,
    tz_name: 'UTC',
    verifyFp,
    webcast_language: 'en',
    post_item_list_request_type: '0',
    needPinnedItemIds: 'false',
  };

  const tracks = [];
  const seen = new Set();
  let cursor = '0';
  let previousCursor = null;
  const maxPages = Math.max(1, Math.ceil(maxTracks / Math.max(1, count)) + 10);
  let pages = 0;

  while (tracks.length < maxTracks && pages < maxPages) {
    pages += 1;
    const params = new URLSearchParams({
      ...baseParams,
      count: String(count),
      cursor: String(cursor),
    });

    let data;
    try {
      const res = await httpFetch(`https://www.tiktok.com/api/favorite/item_list/?${params.toString()}`, {
        cookieHeader,
        referer,
        timeout: 30000,
        headers: { Accept: 'application/json, text/plain, */*' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      try {
        data = JSON.parse(text);
      } catch (_) {
        throw new Error('TikTok hat keine JSON-Antwort geliefert (möglicherweise eine Sicherheitsprüfung oder Blockade). Bitte Cookies neu exportieren oder es später erneut versuchen.');
      }
    } catch (err) {
      if (pages === 1) throw new Error(`Likes konnten nicht geladen werden: ${err.message}`);
      break;
    }

    if (data.statusCode && Number(data.statusCode) !== 0) {
      if (pages === 1) {
        throw new Error(`TikTok meldet einen Fehler (${data.statusCode}${data.status_msg ? `: ${data.status_msg}` : ''}).`);
      }
      break;
    }

    const items = Array.isArray(data.itemList) ? data.itemList : [];
    let added = 0;
    for (const item of items) {
      const track = normalizeItem(item);
      if (!track || seen.has(track.id)) continue;
      seen.add(track.id);
      tracks.push(track);
      added += 1;
      if (tracks.length >= maxTracks) break;
    }

    if (tracks.length >= maxTracks) break;
    if (!items.length) break;
    if (added === 0) break;
    if (data.hasMore === false) break;

    let nextCursor = data.cursor != null && data.cursor !== '' ? String(data.cursor) : '';
    const times = items
      .map((item) => Number(item.createTime) || 0)
      .filter((value) => value > 0);
    const fallbackCursor = () => (times.length ? String(Math.min(...times) * 1000 - 1) : '');

    if (!nextCursor || nextCursor === cursor || nextCursor === previousCursor) {
      nextCursor = fallbackCursor();
    }
    if (!nextCursor) break;
    if (Number(nextCursor) >= Number(cursor)) {
      const fb = fallbackCursor();
      if (!fb || Number(fb) >= Number(cursor)) break;
      nextCursor = fb;
    }

    previousCursor = cursor;
    cursor = nextCursor;
    await delay(120);
  }

  return tracks;
}

function coverMetaPath(id) {
  return path.join(COVER_DIR, `${id}.ct`);
}

function findCachedCover(id) {
  for (const ext of ['jpg', 'jpeg', 'png', 'webp', 'gif']) {
    const file = path.join(COVER_DIR, `${id}.${ext}`);
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > 0) {
        let contentType = 'image/jpeg';
        try {
          const saved = fs.readFileSync(coverMetaPath(id), 'utf8').trim();
          if (saved) contentType = saved;
        } catch (_) {
          // use default content type
        }
        return { file, contentType };
      }
    } catch (_) {
      // ignore
    }
  }
  return null;
}

async function getCover(track) {
  if (!track || !track.id) throw new Error('Track fehlt.');
  const cached = findCachedCover(track.id);
  if (cached) return cached;
  if (!track.cover) throw new Error('Für diesen Track ist kein Cover vorhanden.');

  const res = await httpFetch(track.cover, {
    referer: HOME,
    timeout: 15000,
    headers: { Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8' },
  });
  if (!res.ok) throw new Error(`Cover konnte nicht geladen werden (HTTP ${res.status}).`);
  const rawType = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
  if (!rawType.startsWith('image/')) throw new Error('Antwort war kein Bild.');
  const buffer = Buffer.from(await res.arrayBuffer());
  if (!buffer.length) throw new Error('Cover war leer.');
  if (buffer.length > 15 * 1024 * 1024) throw new Error('Cover ist zu groß.');

  const ext = rawType.includes('png') ? 'png'
    : rawType.includes('webp') ? 'webp'
      : rawType.includes('gif') ? 'gif'
        : rawType.includes('svg') ? 'svg'
          : 'jpg';
  fs.mkdirSync(COVER_DIR, { recursive: true });
  const file = path.join(COVER_DIR, `${track.id}.${ext}`);
  fs.writeFileSync(file, buffer);
  fs.writeFileSync(coverMetaPath(track.id), rawType, 'utf8');
  return { file, contentType: rawType };
}

module.exports = {
  normalizeUsername,
  checkAccountSession,
  resolveSecUid,
  fetchLikedItems,
  normalizeItem,
  pickUrl,
  getCover,
  __internal: { extractUniversalData, solveChallenge, httpFetch },
};
