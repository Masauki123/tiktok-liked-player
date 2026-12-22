const fs = require('fs');
const path = require('path');
const { COOKIES_FILE } = require('./config');

class CookieError extends Error {}

function isTiktokDomain(domain) {
  if (!domain) return true;
  return /(^|\.)tiktok\.com$/i.test(String(domain).trim().replace(/^\.+/, '.'));
}

function cleanCookie(raw, defaultDomain = '.tiktok.com') {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name ?? '').trim();
  const value = String(raw.value ?? '');
  if (!name || !value) return null;
  let domain = String(raw.domain ?? '').trim();
  if (!domain) domain = defaultDomain;
  if (!isTiktokDomain(domain)) return null;
  const cookiePath = String(raw.path ?? '/').trim() || '/';
  let expires = 0;
  if (raw.expirationDate != null) expires = Number(raw.expirationDate) || 0;
  else if (raw.expires != null) expires = Number(raw.expires) || 0;
  else if (raw.expiry != null) expires = Number(raw.expiry) || 0;
  const secure = raw.secure === true || String(raw.secure).toLowerCase() === 'true';
  const httpOnly = raw.httpOnly === true || String(raw.httpOnly).toLowerCase() === 'true';
  return { name, value, domain, path: cookiePath, secure, httpOnly, expires };
}

function parseNetscape(text) {
  const cookies = [];
  for (const rawLine of String(text).split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#HttpOnly_')) {
      line = line.slice('#HttpOnly_'.length);
    } else if (line.startsWith('#') || line.startsWith('$')) {
      continue;
    }
    const parts = line.split('\t');
    if (parts.length < 7) continue;
    const [domain, includeSubdomains, cookiePath, secure, expires, name, ...valueParts] = parts;
    const value = valueParts.join('\t');
    const cookie = cleanCookie({
      name,
      value,
      domain,
      path: cookiePath,
      secure,
      expires,
      httpOnly: rawLine.trim().startsWith('#HttpOnly_'),
    });
    if (cookie) cookies.push(cookie);
    void includeSubdomains;
  }
  return cookies;
}

function parseJsonCookies(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    return [];
  }
  const list = Array.isArray(data) ? data : Array.isArray(data?.cookies) ? data.cookies : [];
  const cookies = [];
  for (const entry of list) {
    const cookie = cleanCookie(entry);
    if (cookie) cookies.push(cookie);
  }
  return cookies;
}

function parseRawHeader(text) {
  let normalized = String(text).trim();
  if (/^cookie\s*:/i.test(normalized)) normalized = normalized.replace(/^cookie\s*:/i, '').trim();
  normalized = normalized.replace(/[\r\n]+/g, ';');
  const cookies = [];
  for (const part of normalized.split(';')) {
    const chunk = part.trim();
    if (!chunk) continue;
    const idx = chunk.indexOf('=');
    if (idx <= 0) continue;
    const name = chunk.slice(0, idx).trim();
    let value = chunk.slice(idx + 1).trim();
    if (!name) continue;
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    const cookie = cleanCookie({ name, value, domain: '.tiktok.com', path: '/', secure: true });
    if (cookie) cookies.push(cookie);
  }
  return cookies;
}

function dedupeCookies(cookies) {
  const map = new Map();
  for (const cookie of cookies) {
    const key = `${cookie.domain}|${cookie.path}|${cookie.name}`;
    map.set(key, cookie);
  }
  return [...map.values()];
}

function parseCookieInput(input) {
  const text = String(input ?? '').trim();
  if (!text) throw new CookieError('Bitte füge deine TikTok-Cookies ein.');

  let cookies = [];
  if (/^#/m.test(text) || /\t/.test(text)) {
    cookies = parseNetscape(text);
  }
  if (!cookies.length && (text.startsWith('[') || text.startsWith('{'))) {
    cookies = parseJsonCookies(text);
  }
  if (!cookies.length) {
    cookies = parseRawHeader(text);
  }
  cookies = dedupeCookies(cookies);

  if (!cookies.length) {
    throw new CookieError('Keine gültigen TikTok-Cookies gefunden. Exportiere die Cookies von tiktok.com als cookies.txt oder füge z. B. "sessionid=..." ein.');
  }

  const hasSession = cookies.some((c) => {
    const n = c.name.toLowerCase();
    return n === 'sessionid' || n === 'sessionid_ss' || n === 'sid_tt';
  });
  if (!hasSession) {
    throw new CookieError('In den Cookies fehlt die TikTok-Session (sessionid). Stelle sicher, dass du bei tiktok.com eingeloggt bist und die Cookies von tiktok.com exportierst.');
  }

  return cookies;
}

function toCookieHeader(cookies) {
  const map = new Map();
  for (const cookie of cookies || []) {
    if (!cookie || !cookie.name) continue;
    map.set(cookie.name, cookie.value ?? '');
  }
  return [...map.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
}

function appendCookies(header, extras) {
  if (!extras || !extras.length) return header || '';
  const map = new Map();
  for (const part of String(header || '').split(';')) {
    const chunk = part.trim();
    if (!chunk) continue;
    const idx = chunk.indexOf('=');
    if (idx <= 0) continue;
    map.set(chunk.slice(0, idx).trim(), chunk.slice(idx + 1).trim());
  }
  for (const extra of extras) {
    if (!extra) continue;
    if (typeof extra === 'string') {
      const idx = extra.indexOf('=');
      if (idx > 0) map.set(extra.slice(0, idx).trim(), extra.slice(idx + 1).trim());
    } else if (extra.name) {
      map.set(String(extra.name), String(extra.value ?? ''));
    }
  }
  return [...map.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
}

function mergeCookies(cookies, extras) {
  const list = Array.isArray(cookies) ? cookies : [];
  const extraEntries = (extras || [])
    .filter((extra) => extra && extra.name && extra.value != null)
    .map((extra) => [String(extra.name), String(extra.value)]);
  if (!extraEntries.length) return list;
  const extraMap = new Map(extraEntries);
  const merged = list.map((cookie) => (
    extraMap.has(cookie.name) ? { ...cookie, value: extraMap.get(cookie.name) } : cookie
  ));
  for (const [name, value] of extraEntries) {
    if (!list.some((cookie) => cookie.name === name)) {
      merged.push({
        name, value, domain: '.tiktok.com', path: '/', secure: true, httpOnly: false, expires: 0,
      });
    }
  }
  return merged;
}

function sanitizeCookieField(value) {
  return String(value ?? '').replace(/[\t\r\n]/g, ' ').trim();
}

function toNetscape(cookies) {
  const lines = ['# Netscape HTTP Cookie File', '# Generated by TikTok Liked Player', ''];
  for (const cookie of cookies || []) {
    if (!cookie || !cookie.name) continue;
    const domain = String(cookie.domain || '.tiktok.com').trim();
    if (!isTiktokDomain(domain)) continue;
    const includeSub = domain.startsWith('.') ? 'TRUE' : 'FALSE';
    const cookiePath = cookie.path || '/';
    const secure = cookie.secure ? 'TRUE' : 'FALSE';
    const expires = Number(cookie.expires) > 0 ? Math.floor(Number(cookie.expires)) : 0;
    lines.push([
      sanitizeCookieField(domain),
      includeSub,
      sanitizeCookieField(cookiePath),
      secure,
      String(expires),
      sanitizeCookieField(cookie.name),
      sanitizeCookieField(cookie.value),
    ].join('\t'));
  }
  return `${lines.join('\n')}\n`;
}

function writeCookiesFile(cookies) {
  fs.mkdirSync(path.dirname(COOKIES_FILE), { recursive: true });
  const tmp = `${COOKIES_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, toNetscape(cookies), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, COOKIES_FILE);
  return COOKIES_FILE;
}

module.exports = {
  CookieError,
  parseCookieInput,
  toCookieHeader,
  appendCookies,
  toNetscape,
  writeCookiesFile,
  parseNetscape,
  parseRawHeader,
  parseJsonCookies,
  mergeCookies,
};
