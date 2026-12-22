const config = require('./config');

const AUTHORIZE_URL = 'https://www.tiktok.com/v2/auth/authorize/';
const TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/';
const USER_INFO_URL = 'https://open.tiktokapis.com/v2/user/info/';

function isConfigured() {
  return Boolean(config.TIKTOK_CLIENT_KEY && config.TIKTOK_CLIENT_SECRET);
}

function missingConfig() {
  const missing = [];
  if (!config.TIKTOK_CLIENT_KEY) missing.push('TIKTOK_CLIENT_KEY');
  if (!config.TIKTOK_CLIENT_SECRET) missing.push('TIKTOK_CLIENT_SECRET');
  return missing;
}

function getRedirectUri(req) {
  if (config.TIKTOK_REDIRECT_URI) return config.TIKTOK_REDIRECT_URI;
  const proto = String(req.protocol || 'http').split(',')[0].trim();
  const host = req.get('host') || 'localhost';
  return `${proto}://${host}/api/oauth/tiktok/callback`;
}

function buildAuthorizeUrl({ redirectUri, state }) {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set('client_key', config.TIKTOK_CLIENT_KEY);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', config.TIKTOK_SCOPES);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  return url.toString();
}

async function parseJsonResponse(res) {
  const text = await res.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch (_) {
    return { _raw: text.slice(0, 300) };
  }
}

async function exchangeCode(code, redirectUri) {
  if (!isConfigured()) throw new Error('TikTok-Login ist nicht konfiguriert.');

  const body = new URLSearchParams({
    client_key: config.TIKTOK_CLIENT_KEY,
    client_secret: config.TIKTOK_CLIENT_SECRET,
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  });

  let res;
  try {
    res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Cache-Control': 'no-cache',
      },
      body: body.toString(),
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    throw new Error(`TikTok-Token-Endpunkt nicht erreichbar (${err.message}).`);
  }

  const json = await parseJsonResponse(res);
  if (!res.ok || json.error || json.error_description || !json.access_token) {
    const reason = json.error_description || json.error || json._raw || `HTTP ${res.status}`;
    throw new Error(`TikTok lehnte den Login ab: ${String(reason).slice(0, 200)}`);
  }
  return json;
}

async function fetchUserInfo(accessToken) {
  const attempts = [
    'open_id,union_id,avatar_url,display_name,username',
    'open_id,union_id,avatar_url,display_name',
  ];
  let lastError = null;

  for (const fields of attempts) {
    const url = `${USER_INFO_URL}?fields=${encodeURIComponent(fields)}`;
    let res;
    try {
      res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Cache-Control': 'no-cache',
        },
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      throw new Error(`TikTok-User-Info nicht erreichbar (${err.message}).`);
    }

    const json = await parseJsonResponse(res);
    const code = String(json?.error?.code || '').toLowerCase();
    if (res.ok && (!code || code === 'ok')) {
      return json?.data?.user || {};
    }
    lastError = new Error(
      json?.error?.message || json?.error_description || json?.error || `TikTok User-Info Fehler (HTTP ${res.status}).`,
    );
  }

  throw lastError || new Error('TikTok User-Info konnte nicht geladen werden.');
}

async function connectWithCode({ code, redirectUri }) {
  const token = await exchangeCode(code, redirectUri);
  let user = {};
  try {
    user = await fetchUserInfo(token.access_token);
  } catch (err) {
    console.warn('[oauth] User-Info konnte nicht geladen werden:', err.message);
  }

  return {
    connected: true,
    openId: String(token.open_id || user.open_id || ''),
    unionId: String(user.union_id || ''),
    displayName: String(user.display_name || ''),
    username: String(user.username || ''),
    avatarUrl: String(user.avatar_url || ''),
    scopes: String(token.scope || config.TIKTOK_SCOPES),
    accessToken: String(token.access_token || ''),
    refreshToken: String(token.refresh_token || ''),
    expiresAt: token.expires_in ? new Date(Date.now() + Number(token.expires_in) * 1000).toISOString() : null,
    connectedAt: new Date().toISOString(),
  };
}

function getStatus(req, oauthState) {
  const connected = Boolean(oauthState && oauthState.connected);
  return {
    configured: isConfigured(),
    missing: missingConfig(),
    redirectUri: getRedirectUri(req),
    configuredScopes: config.TIKTOK_SCOPES,
    connected,
    displayName: connected ? String(oauthState.displayName || '') : '',
    username: connected ? String(oauthState.username || '') : '',
    avatarUrl: connected ? String(oauthState.avatarUrl || '') : '',
    openId: connected ? String(oauthState.openId || '') : '',
    grantedScopes: connected ? String(oauthState.scopes || '') : '',
    connectedAt: connected ? oauthState.connectedAt || null : null,
  };
}

module.exports = {
  isConfigured,
  missingConfig,
  getRedirectUri,
  buildAuthorizeUrl,
  exchangeCode,
  fetchUserInfo,
  connectWithCode,
  getStatus,
};
