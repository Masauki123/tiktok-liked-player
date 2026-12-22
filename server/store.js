const fs = require('fs');
const path = require('path');
const { STATE_FILE } = require('./config');

const EMPTY_STATE = Object.freeze({
  username: '',
  secUid: '',
  cookies: [],
  connectedAt: null,
  lastSync: null,
  tracks: [],
  oauth: null,
});

function cloneEmpty() {
  return { ...EMPTY_STATE, cookies: [], tracks: [] };
}

let cache = null;

function loadState() {
  if (cache) return cache;
  try {
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    cache = {
      ...cloneEmpty(),
      ...parsed,
      cookies: Array.isArray(parsed.cookies) ? parsed.cookies : [],
      tracks: Array.isArray(parsed.tracks) ? parsed.tracks : [],
    };
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.warn('[store] state.json konnte nicht gelesen werden:', err.message);
    }
    cache = cloneEmpty();
  }
  return cache;
}

function saveState(nextState) {
  const state = { ...cloneEmpty(), ...nextState };
  cache = state;
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const tmp = `${STATE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, STATE_FILE);
  return state;
}

function resetState() {
  return saveState(cloneEmpty());
}

module.exports = { loadState, saveState, resetState, EMPTY_STATE };
