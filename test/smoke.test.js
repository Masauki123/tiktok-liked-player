const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ttplayer-test-'));
process.env.DATA_DIR = tmpDir;
process.env.APP_PASSWORD = '';
process.env.TIKTOK_USERNAME = '';
process.env.TIKTOK_COOKIES = '';
process.env.MAX_LIKES = '5';
process.env.TIKTOK_CLIENT_KEY = 'test_client_key';
process.env.TIKTOK_CLIENT_SECRET = 'test_client_secret';
process.env.TIKTOK_REDIRECT_URI = '';
process.env.TIKTOK_SCOPES = 'user.info.basic';

const cookies = require('../server/cookies');
const tiktok = require('../server/tiktok');
const { createApp } = require('../server/app');

test.after(() => {
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch (_) {
    // ignore
  }
});

test('cookies: Netscape export wird geparst und serialisiert', () => {
  const sample = [
    '# Netscape HTTP Cookie File',
    '.tiktok.com\tTRUE\t/\tTRUE\t0\tsessionid\tabc123',
    '.tiktok.com\tTRUE\t/\tTRUE\t0\tttwid\txyz',
    'example.com\tFALSE\t/\tFALSE\t0\tfoo\tbar',
  ].join('\n');

  const parsed = cookies.parseCookieInput(sample);
  assert.equal(parsed.length, 2);
  assert.equal(cookies.toCookieHeader(parsed), 'sessionid=abc123; ttwid=xyz');
  assert.match(cookies.toNetscape(parsed), /\.tiktok\.com\tTRUE\t\/\tTRUE\t0\tsessionid\tabc123/);
});

test('cookies: Raw-Header und JSON-Export werden unterstützt', () => {
  const raw = cookies.parseCookieInput('Cookie: sessionid=abc; tt_chain_token=def==; foo=bar');
  assert.equal(cookies.toCookieHeader(raw), 'sessionid=abc; tt_chain_token=def==; foo=bar');

  const json = JSON.stringify([
    { name: 'sessionid', value: 'j1', domain: '.tiktok.com', path: '/', secure: true, expirationDate: 123 },
    { name: 'other', value: 'x', domain: 'example.com' },
  ]);
  const parsedJson = cookies.parseCookieInput(json);
  assert.equal(parsedJson.length, 1);
  assert.equal(parsedJson[0].expires, 123);
  assert.match(cookies.toNetscape(parsedJson), /\t123\tsessionid\tj1/);
});

test('cookies: fehlende Session wird abgelehnt', () => {
  assert.throws(() => cookies.parseCookieInput('foo=bar; baz=qux'), /sessionid/i);
});

test('cookies: appendCookies ersetzt vorhandene Namen', () => {
  const merged = cookies.appendCookies('a=1; b=2', [
    { name: 'b', value: '3' },
    { name: 'c', value: '4=5' },
  ]);
  assert.equal(merged, 'a=1; b=3; c=4=5');
});

test('tiktok: Username-Normalisierung', () => {
  assert.equal(tiktok.normalizeUsername('@foo_bar'), 'foo_bar');
  assert.equal(tiktok.normalizeUsername('https://www.tiktok.com/@foo.bar?lang=de'), 'foo.bar');
  assert.equal(tiktok.normalizeUsername('foo-bar'), 'foo-bar');
  assert.equal(tiktok.normalizeUsername('bad name'), '');
  assert.equal(tiktok.normalizeUsername(''), '');
});

test('tiktok: normalizeItem mappt Web-API-Item', () => {
  const item = {
    id: '123456',
    desc: '  Hello   world  ',
    author: { uniqueId: 'user1', nickname: 'User One' },
    video: { duration: 12.7, originCover: '//cdn.example/cover.jpg', cover: 'https://cdn.example/cover2.jpg' },
    music: { title: 'sound', authorName: 'artist' },
    createTime: 1700000000,
    stats: { diggCount: 5 },
  };
  const track = tiktok.normalizeItem(item);
  assert.equal(track.id, '123456');
  assert.equal(track.title, 'Hello world');
  assert.equal(track.url, 'https://www.tiktok.com/@user1/video/123456');
  assert.equal(track.cover, 'https://cdn.example/cover.jpg');
  assert.equal(track.duration, 13);
  assert.equal(track.author, 'user1');
  assert.equal(track.authorName, 'User One');
  assert.equal(track.likeCount, 5);
});

test('API smoke: Status, Validierung, 404 und statische Auslieferung', async (t) => {
  const app = createApp();
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const health = await fetch(`${base}/healthz`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });

  const statusRes = await fetch(`${base}/api/status`);
  assert.equal(statusRes.status, 200);
  const status = await statusRes.json();
  assert.equal(status.connected, false);
  assert.equal(status.trackCount, 0);
  assert.ok(status.tools);

  const connectRes = await fetch(`${base}/api/connect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'tiktok', cookies: 'foo=bar' }),
  });
  assert.equal(connectRes.status, 400);
  const connectErr = await connectRes.json();
  assert.match(connectErr.error, /sessionid|gültigen/i);

  const tracksRes = await fetch(`${base}/api/tracks`);
  assert.equal(tracksRes.status, 200);
  const tracksData = await tracksRes.json();
  assert.deepEqual(tracksData.tracks, []);

  const audioRes = await fetch(`${base}/api/tracks/123/audio`);
  assert.equal(audioRes.status, 404);

  const api404 = await fetch(`${base}/api/does-not-exist`);
  assert.equal(api404.status, 404);

  const indexRes = await fetch(`${base}/`);
  assert.equal(indexRes.status, 200);
  const html = await indexRes.text();
  assert.match(html, /TikTok Liked Player/);
});

test('OAuth: Start-URL, State-Check, Token-Tausch (gemockt), Status und Disconnect', async (t) => {
  const app = createApp();
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const status = await (await fetch(`${base}/api/status`)).json();
  assert.equal(status.oauth.configured, true);
  assert.deepEqual(status.oauth.missing, []);
  assert.equal(status.oauth.redirectUri, `${base}/api/oauth/tiktok/callback`);
  assert.equal(status.oauth.connected, false);

  const start = await fetch(`${base}/api/oauth/tiktok/start`, { redirect: 'manual' });
  assert.equal(start.status, 302);
  const authorize = new URL(start.headers.get('location'));
  assert.equal(authorize.origin + authorize.pathname, 'https://www.tiktok.com/v2/auth/authorize/');
  assert.equal(authorize.searchParams.get('client_key'), 'test_client_key');
  assert.equal(authorize.searchParams.get('response_type'), 'code');
  assert.equal(authorize.searchParams.get('scope'), 'user.info.basic');
  assert.equal(authorize.searchParams.get('redirect_uri'), `${base}/api/oauth/tiktok/callback`);
  const state = authorize.searchParams.get('state');
  assert.ok(state && state.length >= 32);

  const setCookies = typeof start.headers.getSetCookie === 'function'
    ? start.headers.getSetCookie()
    : [start.headers.get('set-cookie') || ''];
  const stateCookieHeader = setCookies.find((cookie) => cookie.startsWith('ttplayer_oauth_state=')) || '';
  assert.ok(stateCookieHeader);
  const stateCookie = stateCookieHeader.split(';')[0];

  const bad = await fetch(`${base}/api/oauth/tiktok/callback?code=x&state=wrong`, {
    headers: { Cookie: stateCookie },
    redirect: 'manual',
  });
  assert.equal(bad.status, 302);
  assert.match(bad.headers.get('location'), /oauth=error/);
  assert.match(decodeURIComponent(bad.headers.get('location')), /State/i);

  const realFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, options) => {
    const target = String(url);
    calls.push({ url: target, options });
    if (target.startsWith('https://open.tiktokapis.com/v2/oauth/token/')) {
      return new Response(JSON.stringify({
        access_token: 'access_test',
        expires_in: 3600,
        open_id: 'open_test',
        refresh_token: 'refresh_test',
        refresh_expires_in: 86400,
        scope: 'user.info.basic',
        token_type: 'Bearer',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (target.startsWith('https://open.tiktokapis.com/v2/user/info/')) {
      return new Response(JSON.stringify({
        data: { user: { open_id: 'open_test', union_id: 'union_test', display_name: 'Test User', avatar_url: 'https://cdn.example/avatar.jpg' } },
        error: { code: 'ok', message: '' },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(url, options);
  };

  try {
    const callback = await fetch(`${base}/api/oauth/tiktok/callback?code=test_code&state=${encodeURIComponent(state)}`, {
      headers: { Cookie: stateCookie },
      redirect: 'manual',
    });
    assert.equal(callback.status, 302);
    assert.match(callback.headers.get('location'), /oauth=success/);
  } finally {
    global.fetch = realFetch;
  }

  const tokenCall = calls.find((call) => call.url.includes('/v2/oauth/token/'));
  assert.ok(tokenCall);
  assert.equal(tokenCall.options.method, 'POST');
  assert.match(tokenCall.options.body, /grant_type=authorization_code/);
  assert.match(tokenCall.options.body, /code=test_code/);
  assert.match(tokenCall.options.body, /client_secret=test_client_secret/);
  const userCall = calls.find((call) => call.url.includes('/v2/user/info/'));
  assert.ok(userCall);
  assert.equal(userCall.options.headers.Authorization, 'Bearer access_test');

  const after = await (await fetch(`${base}/api/status`)).json();
  assert.equal(after.oauth.connected, true);
  assert.equal(after.oauth.displayName, 'Test User');
  assert.equal(after.oauth.openId, 'open_test');
  const serialized = JSON.stringify(after);
  assert.equal(serialized.includes('access_test'), false);
  assert.equal(serialized.includes('refresh_test'), false);

  const disconnect = await fetch(`${base}/api/oauth/tiktok/disconnect`, { method: 'POST' });
  assert.equal(disconnect.status, 200);
  const afterDisconnect = await (await fetch(`${base}/api/status`)).json();
  assert.equal(afterDisconnect.oauth.connected, false);

  const config = require('../server/config');
  const saved = { key: config.TIKTOK_CLIENT_KEY, secret: config.TIKTOK_CLIENT_SECRET };
  config.TIKTOK_CLIENT_KEY = '';
  config.TIKTOK_CLIENT_SECRET = '';
  try {
    const notConfigured = await fetch(`${base}/api/oauth/tiktok/start`, { redirect: 'manual' });
    assert.equal(notConfigured.status, 302);
    const errorUrl = new URL(notConfigured.headers.get('location'), base);
    assert.equal(errorUrl.searchParams.get('oauth'), 'error');
    assert.match(errorUrl.searchParams.get('message') || '', /nicht konfiguriert/i);
  } finally {
    config.TIKTOK_CLIENT_KEY = saved.key;
    config.TIKTOK_CLIENT_SECRET = saved.secret;
  }
});
