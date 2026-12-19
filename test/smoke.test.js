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
