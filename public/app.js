(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const el = {
    connectView: $('connectView'),
    playerView: $('playerView'),
    connectForm: $('connectForm'),
    usernameInput: $('usernameInput'),
    cookiesInput: $('cookiesInput'),
    connectError: $('connectError'),
    connectBtn: $('connectBtn'),
    oauthLoginBtn: $('oauthLoginBtn'),
    oauthConnected: $('oauthConnected'),
    oauthAvatar: $('oauthAvatar'),
    oauthName: $('oauthName'),
    oauthSub: $('oauthSub'),
    oauthDisconnectBtn: $('oauthDisconnectBtn'),
    oauthSetupHint: $('oauthSetupHint'),
    localLoginBlock: $('localLoginBlock'),
    localLoginBtn: $('localLoginBtn'),
    localLoginStatus: $('localLoginStatus'),
    qrLoginBlock: $('qrLoginBlock'),
    qrLoginBtn: $('qrLoginBtn'),
    qrLoginPanel: $('qrLoginPanel'),
    qrLoginImg: $('qrLoginImg'),
    qrLoginMessage: $('qrLoginMessage'),
    qrLoginCancelBtn: $('qrLoginCancelBtn'),
    qrLoginError: $('qrLoginError'),
    toolWarning: $('toolWarning'),
    userChip: $('userChip'),
    syncBtn: $('syncBtn'),
    disconnectBtn: $('disconnectBtn'),
    libraryMeta: $('libraryMeta'),
    searchInput: $('searchInput'),
    emptyState: $('emptyState'),
    trackGrid: $('trackGrid'),
    loadMoreBtn: $('loadMoreBtn'),
    playerBar: $('playerBar'),
    npCoverImg: $('npCoverImg'),
    npTitle: $('npTitle'),
    npAuthor: $('npAuthor'),
    shuffleBtn: $('shuffleBtn'),
    prevBtn: $('prevBtn'),
    playBtn: $('playBtn'),
    playIcon: $('playIcon'),
    nextBtn: $('nextBtn'),
    repeatBtn: $('repeatBtn'),
    curTime: $('curTime'),
    seekBar: $('seekBar'),
    durTime: $('durTime'),
    volumeBar: $('volumeBar'),
    openTikTok: $('openTikTok'),
    audio: $('audio'),
    toast: $('toast'),
    passwordModal: $('passwordModal'),
    passwordForm: $('passwordForm'),
    passwordInput: $('passwordInput'),
    passwordError: $('passwordError'),
  };

  const PAGE_SIZE = 48;
  const ICON_PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
  const ICON_PAUSE = '<svg viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';
  const BASE_TITLE = 'TikTok Liked Player';
  const EMPTY_DEFAULT = {
    title: 'Keine Likes gefunden',
    text: 'Deine Liked-Liste ist leer oder konnte nicht geladen werden. Prüfe, ob du in TikTok Videos geliked hast, und klicke oben auf „Aktualisieren“.',
  };

  const state = {
    tracks: [],
    filtered: [],
    renderedCount: 0,
    currentId: null,
    loadingId: null,
    isPlaying: false,
    shuffle: storageGet('ttplayer_shuffle') === '1',
    repeat: storageGet('ttplayer_repeat') || 'off',
    volume: clamp(parseFloat(storageGet('ttplayer_volume') ?? '1'), 0, 1),
    search: '',
    username: '',
    lastSync: null,
    suppressAudioError: false,
    oauthConfigured: false,
  };

  const oauthResult = (() => {
    const params = new URLSearchParams(window.location.search);
    const type = params.get('oauth');
    if (!type) return null;
    const message = params.get('message') || '';
    params.delete('oauth');
    params.delete('message');
    const query = params.toString();
    const cleanUrl = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
    try {
      window.history.replaceState({}, '', cleanUrl);
    } catch (_) {
      // ignore
    }
    return { type, message };
  })();

  let oauthNoticeShown = false;

  let playToken = 0;
  let prefetchTimer = null;
  let bootPollTimer = null;
  let localLoginPollTimer = null;
  let qrPollTimer = null;
  let qrLastVersion = -1;
  let searchTimer = null;
  let toastTimer = null;

  class AuthRequiredError extends Error {}

  // ---------- Helpers ----------

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function storageGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (_) {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (_) {
      // ignore
    }
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[char]));
  }

  function formatTime(value) {
    const total = Math.max(0, Math.floor(Number(value) || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    if (hours > 0) {
      return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
  }

  function formatDate(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('de-DE', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(date);
    } catch (_) {
      return date.toLocaleString();
    }
  }

  function formatAuthor(track) {
    const handle = track.author ? `@${track.author}` : '';
    const name = track.authorName && track.authorName !== track.author ? track.authorName : '';
    if (handle && name) return `${handle} · ${name}`;
    return handle || name || 'Unbekannt';
  }

  function updateRangeFill(input) {
    const min = Number(input.min || 0);
    const max = Number(input.max || 100);
    const value = Number(input.value || 0);
    const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
    input.style.setProperty('--pct', `${clamp(pct, 0, 100)}%`);
  }

  function showToast(message, duration = 4200) {
    if (!message) return;
    el.toast.textContent = message;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, duration);
  }

  function showConnectError(message) {
    el.connectError.textContent = message;
    el.connectError.hidden = !message;
  }

  function hideConnectError() {
    el.connectError.hidden = true;
    el.connectError.textContent = '';
  }

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetch(path, { ...options, headers });
    } catch (_) {
      throw new Error('Der Server ist nicht erreichbar. Bitte Verbindung prüfen.');
    }
    const contentType = res.headers.get('content-type') || '';
    let data;
    if (contentType.includes('application/json')) {
      data = await res.json().catch(() => ({}));
    } else {
      data = await res.text().catch(() => '');
    }
    if (res.status === 401 && data && data.error === 'auth_required') {
      showPasswordModal();
      throw new AuthRequiredError('auth_required');
    }
    if (!res.ok) {
      const message = (data && data.error) || (typeof data === 'string' && data) || `Fehler ${res.status}`;
      throw new Error(message);
    }
    return data;
  }

  // ---------- View switching ----------

  function applyToolStatus(tools) {
    if (!tools) {
      el.toolWarning.hidden = true;
      return;
    }
    const missing = [];
    if (!tools.ytdlp) missing.push('yt-dlp');
    if (!tools.ffmpeg) missing.push('ffmpeg');
    if (!missing.length) {
      el.toolWarning.hidden = true;
      return;
    }
    el.toolWarning.textContent = `⚠️ Auf dem Server fehlt: ${missing.join(' und ')}. Die MP3-Umwandlung funktioniert erst, wenn beides installiert ist.`;
    el.toolWarning.hidden = false;
  }

  function showConnectView() {
    el.connectView.hidden = false;
    el.playerView.hidden = true;
    el.playerBar.hidden = true;
    el.userChip.hidden = true;
    el.syncBtn.hidden = true;
    el.disconnectBtn.hidden = true;
    if (el.connectBtn.dataset.auto !== '1') setConnectLoading(false);
    clearPlayer();
  }

  function showPlayerView() {
    el.connectView.hidden = true;
    el.playerView.hidden = false;
    el.playerBar.hidden = false;
    el.userChip.hidden = false;
    el.syncBtn.hidden = false;
    el.disconnectBtn.hidden = false;
    el.userChip.textContent = state.username ? `@${state.username}` : '';
    el.userChip.title = state.username ? `Verbunden als @${state.username}` : '';
  }

  function clearPlayer() {
    playToken += 1;
    clearPrefetch();
    el.audio.pause();
    el.audio.removeAttribute('src');
    delete el.audio.dataset.trackId;
    try {
      el.audio.load();
    } catch (_) {
      // ignore
    }
    state.currentId = null;
    state.loadingId = null;
    state.isPlaying = false;
    state.suppressAudioError = false;
    updateNowPlayingUI(null);
    updatePlayButton();
    updateTimeline();
    el.seekBar.value = '0';
    updateRangeFill(el.seekBar);
    el.curTime.textContent = '0:00';
    el.durTime.textContent = '0:00';
    updateDocumentTitle();
  }

  // ---------- OAuth (offizieller TikTok-Login) ----------

  function applyOAuthStatus(oauth, connectedViaCookies) {
    const info = oauth || {};
    state.oauthConfigured = Boolean(info.configured);

    if (info.connected) {
      el.oauthConnected.hidden = false;
      el.oauthLoginBtn.hidden = true;
      el.oauthName.textContent = info.displayName || (info.username ? `@${info.username}` : 'TikTok-Account');
      const subParts = [];
      if (info.username && info.displayName) subParts.push(`@${info.username}`);
      subParts.push('Offiziell über TikTok angemeldet');
      el.oauthSub.textContent = subParts.join(' · ');
      if (info.avatarUrl) {
        el.oauthAvatar.onerror = () => { el.oauthAvatar.hidden = true; };
        el.oauthAvatar.onload = () => { el.oauthAvatar.hidden = false; };
        el.oauthAvatar.src = info.avatarUrl;
      } else {
        el.oauthAvatar.hidden = true;
        el.oauthAvatar.removeAttribute('src');
      }
      if (info.username && !connectedViaCookies && !el.usernameInput.value) {
        el.usernameInput.value = info.username;
      }
    } else {
      el.oauthConnected.hidden = true;
      el.oauthLoginBtn.hidden = false;
      el.oauthAvatar.hidden = true;
      el.oauthAvatar.removeAttribute('src');
    }

    if (info.configured) {
      el.oauthLoginBtn.classList.remove('is-unconfigured');
      el.oauthLoginBtn.removeAttribute('aria-disabled');
      el.oauthLoginBtn.title = 'Weiterleitung zu TikTok (Login Kit)';
      el.oauthSetupHint.hidden = true;
    } else {
      el.oauthLoginBtn.classList.add('is-unconfigured');
      el.oauthLoginBtn.setAttribute('aria-disabled', 'true');
      el.oauthLoginBtn.title = 'Noch nicht konfiguriert';
      const missing = Array.isArray(info.missing) && info.missing.length
        ? info.missing
        : ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'];
      const redirectUri = info.redirectUri || `${window.location.origin}/api/oauth/tiktok/callback`;
      el.oauthSetupHint.innerHTML = `Noch nicht eingerichtet: Setze auf dem Server <code>${missing.map(escapeHtml).join('</code> und <code>')}</code> (TikTok Developer App → Login Kit). Als Redirect-URI eintragen: <code>${escapeHtml(redirectUri)}</code> – danach ist der Button aktiv.`;
      el.oauthSetupHint.hidden = false;
    }
  }

  function maybeShowOAuthNotice(status) {
    if (!oauthResult || oauthNoticeShown) return;
    oauthNoticeShown = true;
    if (oauthResult.type === 'success') {
      const oauth = status.oauth || {};
      const name = oauth.displayName || (oauth.username ? `@${oauth.username}` : '');
      if (status.connected) {
        showToast(name ? `Mit TikTok verbunden als ${name}.` : 'Mit TikTok verbunden.', 4500);
      } else {
        showToast(`${name ? `Offiziell als ${name} angemeldet.` : 'Offiziell mit TikTok angemeldet.'} Für deine Likes füge jetzt noch die Cookies unten ein.`, 7500);
      }
      return;
    }
    if (oauthResult.type === 'error') {
      const message = oauthResult.message || 'Unbekannter Fehler';
      showToast(`TikTok-Login fehlgeschlagen: ${message}`, 8000);
      if (!el.connectView.hidden) showConnectError(`TikTok-Login fehlgeschlagen: ${message}`);
    }
  }

  // ---------- Lokaler Login im Browser-Fenster ----------

  function localLoginActive(info) {
    return ['starting', 'waiting', 'connecting'].includes(info?.state);
  }

  function stopLocalLoginPoll() {
    if (localLoginPollTimer) {
      clearTimeout(localLoginPollTimer);
      localLoginPollTimer = null;
    }
  }

  function renderLocalLogin(info) {
    const data = info || {};
    const available = data.available !== false;
    el.localLoginBlock.hidden = !available;
    if (!available) {
      stopLocalLoginPoll();
      return;
    }

    const active = localLoginActive(data);
    el.localLoginBtn.disabled = active;
    if (active) {
      el.localLoginStatus.hidden = false;
      el.localLoginStatus.className = 'oauth-setup';
      el.localLoginStatus.textContent = data.message || 'Login-Fenster geöffnet …';
    } else if (data.state === 'error') {
      el.localLoginStatus.hidden = false;
      el.localLoginStatus.className = 'form-error';
      el.localLoginStatus.textContent = data.message || 'Login fehlgeschlagen.';
    } else if (data.state === 'done') {
      el.localLoginStatus.hidden = false;
      el.localLoginStatus.className = 'oauth-setup';
      el.localLoginStatus.textContent = data.message || 'Verbunden.';
    } else {
      el.localLoginStatus.hidden = true;
      el.localLoginStatus.className = 'oauth-setup';
      el.localLoginStatus.textContent = '';
    }
  }

  function scheduleLocalLoginPoll(delayMs = 1800) {
    if (localLoginPollTimer) return;
    localLoginPollTimer = setTimeout(() => {
      localLoginPollTimer = null;
      void pollLocalLogin();
    }, delayMs);
  }

  async function pollLocalLogin() {
    let info;
    try {
      info = await api('/api/login/browser/status');
    } catch (err) {
      if (err instanceof AuthRequiredError) return;
      showToast(err.message || 'Login-Status nicht erreichbar.', 5000);
      el.localLoginBtn.disabled = false;
      return;
    }
    renderLocalLogin(info);
    if (localLoginActive(info)) {
      scheduleLocalLoginPoll();
    } else if (info.state === 'done') {
      showToast(info.message || 'Mit TikTok verbunden.', 5000);
      await boot();
    }
  }

  // ---------- QR-Login ----------

  function qrLoginActive(info) {
    return ['starting', 'qr', 'connecting'].includes(info?.state);
  }

  function stopQrLoginPoll() {
    if (qrPollTimer) {
      clearTimeout(qrPollTimer);
      qrPollTimer = null;
    }
  }

  function setQrButtonLabel(text) {
    const label = el.qrLoginBtn.querySelector('.btn-label');
    if (label) label.textContent = text;
  }

  function renderQrLogin(info) {
    const data = info || {};
    const available = data.available !== false;
    el.qrLoginBlock.hidden = !available;
    if (!available) {
      stopQrLoginPoll();
      return;
    }

    const active = qrLoginActive(data);
    el.qrLoginBtn.disabled = active;
    setQrButtonLabel(active ? 'QR-Login läuft …' : 'QR-Code anzeigen & mit TikTok verbinden');

    if (active) {
      el.qrLoginPanel.hidden = false;
      el.qrLoginError.hidden = true;
      el.qrLoginMessage.textContent = data.message || 'QR-Code wird geladen …';
      if (data.state === 'qr' && data.qrVersion) {
        el.qrLoginPanel.classList.add('ready');
        if (data.qrVersion !== qrLastVersion) {
          qrLastVersion = data.qrVersion;
          el.qrLoginImg.src = `/api/login/qr/image?v=${encodeURIComponent(data.qrVersion)}`;
        }
      } else {
        el.qrLoginPanel.classList.remove('ready');
      }
    } else {
      el.qrLoginPanel.hidden = true;
      el.qrLoginPanel.classList.remove('ready');
      el.qrLoginImg.removeAttribute('src');
      qrLastVersion = -1;
      if (data.state === 'error') {
        el.qrLoginError.hidden = false;
        el.qrLoginError.textContent = data.message || 'QR-Login fehlgeschlagen.';
      } else {
        el.qrLoginError.hidden = true;
      }
    }
  }

  function scheduleQrLoginPoll(delayMs = 1500) {
    if (qrPollTimer) return;
    qrPollTimer = setTimeout(() => {
      qrPollTimer = null;
      void pollQrLogin();
    }, delayMs);
  }

  async function pollQrLogin() {
    let info;
    try {
      info = await api('/api/login/qr/status');
    } catch (err) {
      if (err instanceof AuthRequiredError) return;
      showToast(err.message || 'QR-Login-Status nicht erreichbar.', 5000);
      el.qrLoginBtn.disabled = false;
      setQrButtonLabel('QR-Code anzeigen & mit TikTok verbinden');
      return;
    }
    renderQrLogin(info);
    if (qrLoginActive(info)) {
      scheduleQrLoginPoll();
    } else if (info.state === 'done') {
      showToast(info.message || 'Mit TikTok verbunden.', 6000);
      await boot();
    }
  }

  // ---------- Boot / status ----------

  async function boot() {
    clearTimeout(bootPollTimer);
    let status;
    try {
      status = await api('/api/status');
    } catch (err) {
      if (err instanceof AuthRequiredError) return;
      showToast(err.message || 'Server nicht erreichbar.', 6000);
      return;
    }

    state.username = status.username || state.username || '';
    applyToolStatus(status.tools);
    applyOAuthStatus(status.oauth || {}, Boolean(status.connected));
    const loginInfo = { ...(status.login || {}), available: Boolean(status.loginWindowAvailable) };
    renderLocalLogin(loginInfo);
    if (localLoginActive(loginInfo)) scheduleLocalLoginPoll(1200);
    const qrInfo = { ...(status.qrLogin || {}), available: status.qrLogin ? status.qrLogin.available !== false : true };
    renderQrLogin(qrInfo);
    if (qrLoginActive(qrInfo)) scheduleQrLoginPoll(1000);

    if (status.connected) {
      el.connectBtn.dataset.auto = '0';
      setConnectLoading(false);
      try {
        await loadTracks();
      } catch (err) {
        if (err instanceof AuthRequiredError) return;
        showToast(err.message || 'Tracks konnten nicht geladen werden.', 6000);
      }
      showPlayerView();
    } else {
      showConnectView();
      if (status.autoConnecting) {
        el.connectBtn.dataset.auto = '1';
        setConnectLoading(true, 'Automatische Verbindung läuft …');
        bootPollTimer = setTimeout(() => { void boot(); }, 2500);
      } else if (el.connectBtn.dataset.auto === '1') {
        el.connectBtn.dataset.auto = '0';
        setConnectLoading(false);
      }
    }
    maybeShowOAuthNotice(status);
  }

  async function loadTracks() {
    const data = await api('/api/tracks');
    state.tracks = Array.isArray(data.tracks) ? data.tracks : [];
    state.username = data.username || state.username;
    state.lastSync = data.lastSync || null;
    if (state.username) el.userChip.textContent = `@${state.username}`;
    if (state.currentId && !state.tracks.some((track) => track.id === state.currentId)) {
      clearPlayer();
    }
    applyFilter();
    updateLibraryMeta();
  }

  function updateLibraryMeta() {
    const total = state.tracks.length;
    if (!total) {
      el.libraryMeta.textContent = 'Noch keine Titel geladen.';
      return;
    }
    const cached = state.tracks.filter((track) => track.cached).length;
    const parts = [`${total} Titel`, `${cached} als MP3 im Cache`];
    if (state.lastSync) parts.push(`Zuletzt synchronisiert: ${formatDate(state.lastSync)}`);
    el.libraryMeta.textContent = parts.join(' · ');
  }

  function setConnectLoading(loading, label) {
    el.connectBtn.disabled = loading;
    el.usernameInput.disabled = loading;
    el.cookiesInput.disabled = loading;
    el.connectBtn.classList.toggle('loading', loading);
    const labelEl = el.connectBtn.querySelector('.btn-label');
    if (labelEl) labelEl.textContent = loading ? (label || 'Verbinde …') : 'Verbinden & Likes laden';
  }

  // ---------- Connect / sync / disconnect ----------

  el.connectForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideConnectError();
    const username = el.usernameInput.value.trim();
    const cookies = el.cookiesInput.value.trim();
    if (!username || !cookies) {
      showConnectError('Bitte gib deinen TikTok-Username und deine Cookies ein.');
      return;
    }
    el.connectBtn.dataset.auto = '0';
    setConnectLoading(true, 'Verbinde mit TikTok & lade Likes …');
    try {
      const result = await api('/api/connect', {
        method: 'POST',
        body: JSON.stringify({ username, cookies }),
      });
      el.cookiesInput.value = '';
      setConnectLoading(false);
      if (result.warning) showToast(result.warning, 7500);
      await boot();
    } catch (err) {
      setConnectLoading(false);
      if (err instanceof AuthRequiredError) return;
      showConnectError(err.message || 'Verbindung fehlgeschlagen.');
    }
  });

  el.syncBtn.addEventListener('click', async () => {
    if (el.syncBtn.disabled) return;
    el.syncBtn.disabled = true;
    el.syncBtn.classList.add('loading');
    try {
      const result = await api('/api/sync', { method: 'POST' });
      await loadTracks();
      showToast(`${result.count} Likes geladen.`);
    } catch (err) {
      if (!(err instanceof AuthRequiredError)) showToast(err.message || 'Aktualisieren fehlgeschlagen.', 7500);
    } finally {
      el.syncBtn.disabled = false;
      el.syncBtn.classList.remove('loading');
    }
  });

  el.disconnectBtn.addEventListener('click', async () => {
    if (el.disconnectBtn.disabled) return;
    if (!window.confirm('Wirklich abmelden? Cookies und Like-Liste werden vom Server entfernt. Bereits erzeugte MP3s bleiben auf dem Server.')) return;
    el.disconnectBtn.disabled = true;
    try {
      await api('/api/disconnect', { method: 'POST' });
      state.tracks = [];
      state.filtered = [];
      state.search = '';
      el.searchInput.value = '';
      showToast('Abgemeldet.');
      await boot();
    } catch (err) {
      if (!(err instanceof AuthRequiredError)) showToast(err.message || 'Abmelden fehlgeschlagen.', 6000);
    } finally {
      el.disconnectBtn.disabled = false;
    }
  });

  el.qrLoginBtn.addEventListener('click', async () => {
    if (el.qrLoginBtn.disabled) return;
    el.qrLoginBtn.disabled = true;
    setQrButtonLabel('QR-Code wird geladen …');
    el.qrLoginError.hidden = true;
    stopQrLoginPoll();
    try {
      const info = await api('/api/login/qr/start', { method: 'POST' });
      renderQrLogin(info);
      if (qrLoginActive(info)) {
        scheduleQrLoginPoll(700);
      } else if (info.state === 'error') {
        el.qrLoginError.hidden = false;
        el.qrLoginError.textContent = info.message || 'QR-Login fehlgeschlagen.';
      }
    } catch (err) {
      el.qrLoginBtn.disabled = false;
      setQrButtonLabel('QR-Code anzeigen & mit TikTok verbinden');
      if (err instanceof AuthRequiredError) return;
      el.qrLoginError.hidden = false;
      el.qrLoginError.textContent = err.message || 'QR-Login konnte nicht gestartet werden.';
    }
  });

  el.qrLoginCancelBtn.addEventListener('click', async () => {
    if (el.qrLoginCancelBtn.disabled) return;
    el.qrLoginCancelBtn.disabled = true;
    try {
      const info = await api('/api/login/qr/cancel', { method: 'POST' });
      stopQrLoginPoll();
      renderQrLogin(info);
      if (qrLoginActive(info)) scheduleQrLoginPoll(1000);
    } catch (err) {
      if (!(err instanceof AuthRequiredError)) showToast(err.message || 'Abbrechen fehlgeschlagen.', 5000);
    } finally {
      el.qrLoginCancelBtn.disabled = false;
    }
  });

  el.localLoginBtn.addEventListener('click', async () => {
    if (el.localLoginBtn.disabled) return;
    el.localLoginBtn.disabled = true;
    stopLocalLoginPoll();
    try {
      const info = await api('/api/login/browser', { method: 'POST' });
      renderLocalLogin(info);
      if (localLoginActive(info)) {
        scheduleLocalLoginPoll(1000);
      } else if (info.state === 'error') {
        showToast(info.message || 'Login-Fenster konnte nicht geöffnet werden.', 7000);
      }
    } catch (err) {
      el.localLoginBtn.disabled = false;
      if (err instanceof AuthRequiredError) return;
      showToast(err.message || 'Login-Fenster konnte nicht geöffnet werden.', 7000);
    }
  });

  el.oauthLoginBtn.addEventListener('click', (event) => {
    if (state.oauthConfigured) return;
    event.preventDefault();
    showToast('Offizieller TikTok-Login ist noch nicht konfiguriert: Setze TIKTOK_CLIENT_KEY und TIKTOK_CLIENT_SECRET auf dem Server.', 7000);
  });

  el.oauthDisconnectBtn.addEventListener('click', async () => {
    if (el.oauthDisconnectBtn.disabled) return;
    el.oauthDisconnectBtn.disabled = true;
    try {
      await api('/api/oauth/tiktok/disconnect', { method: 'POST' });
      showToast('TikTok-Login getrennt.');
      await boot();
    } catch (err) {
      if (!(err instanceof AuthRequiredError)) showToast(err.message || 'Trennen fehlgeschlagen.', 6000);
    } finally {
      el.oauthDisconnectBtn.disabled = false;
    }
  });

  // ---------- Library rendering ----------

  function updateModeButtons() {
    el.shuffleBtn.classList.toggle('active', state.shuffle);
    el.shuffleBtn.setAttribute('aria-pressed', String(state.shuffle));
    el.shuffleBtn.title = `Shuffle: ${state.shuffle ? 'An' : 'Aus'}`;
    el.repeatBtn.classList.toggle('active', state.repeat !== 'off');
    el.repeatBtn.classList.toggle('repeat-one', state.repeat === 'one');
    const labels = { off: 'Aus', all: 'Alle', one: 'Einer' };
    const label = labels[state.repeat] || labels.off;
    el.repeatBtn.title = `Wiederholen: ${label}`;
    el.repeatBtn.setAttribute('aria-label', `Wiederholen: ${label}`);
  }

  function syncCardState(card) {
    const id = card.dataset.id;
    card.classList.toggle('active', id === state.currentId);
    card.classList.toggle('playing', id === state.currentId && state.isPlaying);
    card.classList.toggle('loading', id === state.loadingId);
  }

  function updateAllCardStates() {
    el.trackGrid.querySelectorAll('.track-card').forEach(syncCardState);
  }

  function createTrackCard(track) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'track-card';
    card.dataset.id = track.id;
    card.setAttribute('aria-label', `${track.title || 'Track'} von ${track.authorName || track.author || 'Unbekannt'} abspielen`);

    const durationBadge = track.duration > 0
      ? `<span class="duration-badge">${escapeHtml(formatTime(track.duration))}</span>`
      : '';

    card.innerHTML = `
      <div class="cover-wrap">
        <span class="cover-fallback" aria-hidden="true">♪</span>
        <img class="cover" loading="lazy" decoding="async" alt="">
        ${durationBadge}
        <span class="card-play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></span>
        <span class="playing-bars" aria-hidden="true"><i></i><i></i><i></i></span>
        <span class="card-spinner" aria-hidden="true"></span>
      </div>
      <div class="track-info">
        <div class="track-title">${escapeHtml(track.title || 'Ohne Titel')}</div>
        <div class="track-author">${escapeHtml(formatAuthor(track))}</div>
      </div>`;

    const img = card.querySelector('.cover');
    img.addEventListener('error', () => {
      img.style.display = 'none';
    }, { once: true });
    img.src = track.coverUrl || `/api/tracks/${encodeURIComponent(track.id)}/cover`;

    syncCardState(card);
    return card;
  }

  function updateEmptyState() {
    const hasTracks = state.tracks.length > 0;
    const hasFiltered = state.filtered.length > 0;
    const titleEl = el.emptyState.querySelector('h2');
    const textEl = el.emptyState.querySelector('p');

    if (hasTracks && hasFiltered) {
      el.emptyState.hidden = true;
      el.trackGrid.hidden = false;
      return;
    }

    el.emptyState.hidden = false;
    el.trackGrid.hidden = true;
    el.loadMoreBtn.hidden = true;

    if (hasTracks && !hasFiltered && state.search.trim()) {
      titleEl.textContent = 'Nichts gefunden';
      textEl.textContent = `Kein Titel passt zu „${state.search.trim()}“. Versuche einen anderen Suchbegriff.`;
    } else {
      titleEl.textContent = EMPTY_DEFAULT.title;
      textEl.textContent = EMPTY_DEFAULT.text;
    }
  }

  function renderMore() {
    if (state.renderedCount >= state.filtered.length) {
      el.loadMoreBtn.hidden = true;
      return;
    }
    const slice = state.filtered.slice(state.renderedCount, state.renderedCount + PAGE_SIZE);
    const fragment = document.createDocumentFragment();
    for (const track of slice) fragment.appendChild(createTrackCard(track));
    el.trackGrid.appendChild(fragment);
    state.renderedCount += slice.length;

    const remaining = state.filtered.length - state.renderedCount;
    el.loadMoreBtn.hidden = remaining <= 0;
    el.loadMoreBtn.textContent = `Mehr anzeigen (${remaining})`;
  }

  function applyFilter() {
    const query = state.search.trim().toLowerCase();
    if (!query) {
      state.filtered = state.tracks.slice();
    } else {
      state.filtered = state.tracks.filter((track) => {
        const haystack = `${track.title || ''} ${track.author || ''} ${track.authorName || ''} ${track.musicTitle || ''}`.toLowerCase();
        return haystack.includes(query);
      });
    }
    state.renderedCount = 0;
    el.trackGrid.innerHTML = '';
    updateEmptyState();
    if (state.filtered.length) {
      el.trackGrid.hidden = false;
      renderMore();
    }
  }

  el.loadMoreBtn.addEventListener('click', () => {
    renderMore();
  });

  el.searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = el.searchInput.value;
      applyFilter();
    }, 100);
  });

  // ---------- Playback ----------

  function getCurrentTrack() {
    return state.tracks.find((track) => track.id === state.currentId) || null;
  }

  function getCurrentIndex() {
    return state.tracks.findIndex((track) => track.id === state.currentId);
  }

  function randomOtherTrack() {
    if (state.tracks.length < 2) return null;
    for (let i = 0; i < 8; i += 1) {
      const candidate = state.tracks[Math.floor(Math.random() * state.tracks.length)];
      if (candidate && candidate.id !== state.currentId) return candidate;
    }
    const index = getCurrentIndex();
    return state.tracks[(Math.max(0, index) + 1) % state.tracks.length] || null;
  }

  function updatePlayButton() {
    const loading = Boolean(state.loadingId && state.loadingId === state.currentId);
    el.playBtn.classList.toggle('loading', loading);
    if (loading) {
      el.playBtn.setAttribute('aria-label', 'Lädt …');
      el.playBtn.title = 'Audio wird geladen …';
      return;
    }
    el.playIcon.innerHTML = state.isPlaying ? ICON_PAUSE : ICON_PLAY;
    el.playBtn.setAttribute('aria-label', state.isPlaying ? 'Pause' : 'Abspielen');
    el.playBtn.title = state.isPlaying ? 'Pause' : 'Abspielen';
  }

  function updateNowPlayingUI(track) {
    if (!track) {
      el.npTitle.textContent = 'Nichts ausgewählt';
      el.npAuthor.textContent = 'Wähle einen Track aus deinen Likes';
      el.npCoverImg.hidden = true;
      el.npCoverImg.removeAttribute('src');
      el.openTikTok.hidden = true;
      el.openTikTok.href = '#';
      updateMediaSession(null);
      return;
    }
    el.npTitle.textContent = track.title || 'Ohne Titel';
    el.npAuthor.textContent = formatAuthor(track);
    el.npCoverImg.hidden = true;
    el.npCoverImg.onload = () => { el.npCoverImg.hidden = false; };
    el.npCoverImg.onerror = () => { el.npCoverImg.hidden = true; };
    el.npCoverImg.src = track.coverUrl || `/api/tracks/${encodeURIComponent(track.id)}/cover`;
    el.openTikTok.hidden = false;
    el.openTikTok.href = track.url;
    updateMediaSession(track);
  }

  function updateDocumentTitle() {
    if (!state.currentId || !state.isPlaying) {
      document.title = BASE_TITLE;
      return;
    }
    const track = getCurrentTrack();
    if (!track) {
      document.title = BASE_TITLE;
      return;
    }
    const title = (track.title || 'Ohne Titel').slice(0, 54);
    document.title = `▶ ${title} · ${BASE_TITLE}`;
  }

  async function selectTrack(id, autoplay = true) {
    const track = state.tracks.find((item) => item.id === id);
    if (!track) return;
    if (state.currentId !== id) {
      clearPrefetch();
      state.loadingId = null;
    }
    state.currentId = id;
    updateNowPlayingUI(track);
    updateAllCardStates();
    if (!autoplay) return;
    await playCurrent();
  }

  async function playCurrent() {
    let track = getCurrentTrack();
    if (!track) {
      const first = state.filtered[0] || state.tracks[0];
      if (!first) {
        showToast('Keine Tracks vorhanden.');
        return;
      }
      state.currentId = first.id;
      updateNowPlayingUI(first);
      updateAllCardStates();
      track = first;
    }

    if (state.loadingId === track.id && el.audio.dataset.trackId === track.id) {
      if (!el.audio.paused) return;
      return;
    }

    const src = `/api/tracks/${encodeURIComponent(track.id)}/audio`;

    if (el.audio.dataset.trackId !== track.id) {
      const token = ++playToken;
      state.loadingId = track.id;
      state.suppressAudioError = true;
      clearPrefetch();
      updatePlayButton();
      updateAllCardStates();

      const probePromise = fetch(src, { headers: { Range: 'bytes=0-1' } }).then(async (res) => {
        if (res.status === 401) {
          let data = null;
          try { data = await res.json(); } catch (_) { /* ignore */ }
          if (data && data.error === 'auth_required') {
            const err = new AuthRequiredError('auth_required');
            showPasswordModal();
            throw err;
          }
        }
        if (!res.ok) {
          let message = `Audio konnte nicht geladen werden (HTTP ${res.status}).`;
          try {
            const data = await res.json();
            if (data && data.error) message = data.error;
          } catch (_) { /* ignore */ }
          throw new Error(message);
        }
        try { await res.arrayBuffer(); } catch (_) { /* ignore */ }
        return true;
      });

      // Wiedergabe sofort im User-Gesture-Kontext starten (wichtig für iOS)
      el.audio.dataset.trackId = track.id;
      el.audio.src = src;
      let playPromise = null;
      try {
        playPromise = el.audio.play();
      } catch (_) {
        playPromise = null;
      }
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => { /* Fehler wird über den Probe-Request gemeldet */ });
      }

      probePromise.then(() => {
        if (token !== playToken) return;
        state.loadingId = null;
        track.cached = true;
        updateLibraryMeta();
        updatePlayButton();
        updateAllCardStates();
      }).catch((err) => {
        if (token !== playToken) return;
        state.loadingId = null;
        state.suppressAudioError = false;
        updatePlayButton();
        updateAllCardStates();
        if (err instanceof AuthRequiredError) return;
        showToast(err.message || 'Audio konnte nicht geladen werden.', 8000);
        if (el.audio.dataset.trackId === track.id) {
          try { el.audio.pause(); } catch (_) { /* ignore */ }
          el.audio.removeAttribute('src');
          delete el.audio.dataset.trackId;
          try { el.audio.load(); } catch (_) { /* ignore */ }
        }
      });
      return;
    }

    try {
      if (el.audio.ended) el.audio.currentTime = 0;
      await el.audio.play();
    } catch (err) {
      if (err && err.name !== 'AbortError') {
        showToast('Wiedergabe konnte nicht gestartet werden. Bitte tippe erneut auf Play.');
      }
    }
  }

  function togglePlay() {
    if (!state.currentId) {
      void playCurrent();
      return;
    }
    if (state.loadingId === state.currentId) {
      if (!el.audio.paused) el.audio.pause();
      return;
    }
    if (el.audio.paused) {
      void playCurrent();
    } else {
      el.audio.pause();
    }
  }

  async function playAdjacent(step) {
    const list = state.tracks;
    if (!list.length) return;
    let next = null;
    if (step > 0 && state.shuffle) next = randomOtherTrack();
    if (!next) {
      const index = getCurrentIndex();
      let nextIndex;
      if (index < 0) nextIndex = step > 0 ? 0 : list.length - 1;
      else nextIndex = index + step;
      nextIndex = ((nextIndex % list.length) + list.length) % list.length;
      next = list[nextIndex];
    }
    if (next) await selectTrack(next.id);
  }

  async function handleTrackEnded() {
    if (state.repeat === 'one') {
      el.audio.currentTime = 0;
      try { await el.audio.play(); } catch (_) { /* ignore */ }
      return;
    }
    if (state.shuffle) {
      const next = randomOtherTrack();
      if (next) {
        await selectTrack(next.id);
        return;
      }
    }
    const index = getCurrentIndex();
    if (index >= 0 && index + 1 < state.tracks.length) {
      await selectTrack(state.tracks[index + 1].id);
      return;
    }
    if (state.repeat === 'all' && state.tracks.length) {
      await selectTrack(state.tracks[0].id);
      return;
    }
    state.isPlaying = false;
    updatePlayButton();
    updateAllCardStates();
    updateMediaSessionState('paused');
    updateDocumentTitle();
    if (Number.isFinite(el.audio.duration)) {
      el.curTime.textContent = formatTime(el.audio.duration);
      el.seekBar.value = '100';
      updateRangeFill(el.seekBar);
    }
  }

  // ---------- Timeline / seek / volume ----------

  function updateDurationUI() {
    const duration = el.audio.duration;
    if (Number.isFinite(duration) && duration > 0) {
      el.durTime.textContent = formatTime(duration);
    } else if (!state.currentId) {
      el.durTime.textContent = '0:00';
    }
  }

  function updateTimeline() {
    const duration = el.audio.duration;
    updateDurationUI();
    if (!Number.isFinite(duration) || duration <= 0) {
      if (document.activeElement !== el.seekBar) {
        el.seekBar.value = '0';
        updateRangeFill(el.seekBar);
      }
      if (!state.currentId) el.curTime.textContent = '0:00';
      return;
    }
    if (document.activeElement !== el.seekBar) {
      const pct = clamp((el.audio.currentTime / duration) * 100, 0, 100);
      el.seekBar.value = String(pct);
      updateRangeFill(el.seekBar);
      el.curTime.textContent = formatTime(el.audio.currentTime);
    }
    updateMediaPosition();
  }

  el.seekBar.addEventListener('input', () => {
    updateRangeFill(el.seekBar);
    const duration = el.audio.duration;
    if (Number.isFinite(duration) && duration > 0) {
      const target = (Number(el.seekBar.value) / 100) * duration;
      el.audio.currentTime = target;
      el.curTime.textContent = formatTime(target);
    }
  });

  el.seekBar.addEventListener('change', () => {
    el.seekBar.blur();
  });

  el.volumeBar.value = String(state.volume);
  el.audio.volume = state.volume;
  updateRangeFill(el.volumeBar);

  el.volumeBar.addEventListener('input', () => {
    const volume = clamp(Number(el.volumeBar.value), 0, 1);
    el.audio.volume = volume;
    state.volume = volume;
    storageSet('ttplayer_volume', String(volume));
    updateRangeFill(el.volumeBar);
  });

  // ---------- Player events ----------

  el.audio.addEventListener('playing', () => {
    state.isPlaying = true;
    state.suppressAudioError = false;
    state.loadingId = null;
    updatePlayButton();
    updateAllCardStates();
    updateMediaSessionState('playing');
    updateDocumentTitle();
    schedulePrefetch();
  });

  el.audio.addEventListener('pause', () => {
    state.isPlaying = false;
    updatePlayButton();
    updateAllCardStates();
    updateMediaSessionState('paused');
    updateDocumentTitle();
    clearPrefetch();
  });

  el.audio.addEventListener('ended', () => {
    state.isPlaying = false;
    updatePlayButton();
    updateAllCardStates();
    void handleTrackEnded();
  });

  el.audio.addEventListener('loadedmetadata', updateDurationUI);
  el.audio.addEventListener('durationchange', updateDurationUI);
  el.audio.addEventListener('timeupdate', updateTimeline);

  el.audio.addEventListener('error', () => {
    if (state.suppressAudioError) return;
    if (!el.audio.dataset.trackId || state.loadingId === state.currentId) return;
    state.isPlaying = false;
    updatePlayButton();
    updateAllCardStates();
    updateMediaSessionState('paused');
    showToast('Audio-Stream-Fehler. Bitte versuche es erneut.', 5000);
  });

  // ---------- Controls ----------

  el.playBtn.addEventListener('click', togglePlay);
  el.prevBtn.addEventListener('click', () => { void playAdjacent(-1); });
  el.nextBtn.addEventListener('click', () => { void playAdjacent(1); });

  el.shuffleBtn.addEventListener('click', () => {
    state.shuffle = !state.shuffle;
    storageSet('ttplayer_shuffle', state.shuffle ? '1' : '0');
    updateModeButtons();
    showToast(state.shuffle ? 'Shuffle an' : 'Shuffle aus', 1600);
  });

  const REPEAT_CYCLE = ['off', 'all', 'one'];
  el.repeatBtn.addEventListener('click', () => {
    const idx = REPEAT_CYCLE.indexOf(state.repeat);
    state.repeat = REPEAT_CYCLE[(idx + 1) % REPEAT_CYCLE.length];
    storageSet('ttplayer_repeat', state.repeat);
    updateModeButtons();
    const labels = { off: 'Wiederholen aus', all: 'Alle wiederholen', one: 'Titel wiederholen' };
    showToast(labels[state.repeat], 1600);
  });

  el.trackGrid.addEventListener('click', (event) => {
    const card = event.target.closest('.track-card');
    if (!card || !el.trackGrid.contains(card)) return;
    const id = card.dataset.id;
    if (id === state.currentId) {
      if (state.loadingId === id) return;
      if (!el.audio.paused) {
        el.audio.pause();
      } else if (el.audio.dataset.trackId === id) {
        void playCurrent();
      } else {
        void selectTrack(id);
      }
      return;
    }
    void selectTrack(id);
  });

  document.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' || event.repeat) return;
    const target = event.target;
    const tag = (target && target.tagName ? target.tagName : '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'button' || tag === 'a' || (target && target.isContentEditable)) return;
    if (el.playerView.hidden || !state.tracks.length || !el.passwordModal.hidden) return;
    event.preventDefault();
    togglePlay();
  });

  // ---------- Media Session (Lock-Screen / Handy) ----------

  function updateMediaSession(track) {
    if (!('mediaSession' in navigator)) return;
    if (!track) {
      try { navigator.mediaSession.metadata = null; } catch (_) { /* ignore */ }
      return;
    }
    try {
      const artwork = [];
      try {
        artwork.push({ src: new URL(track.coverUrl || `/api/tracks/${encodeURIComponent(track.id)}/cover`, window.location.href).href, sizes: '512x512' });
      } catch (_) { /* ignore */ }
      navigator.mediaSession.metadata = new window.MediaMetadata({
        title: track.title || 'TikTok Liked Video',
        artist: track.authorName || track.author || '',
        album: 'TikTok Likes',
        artwork,
      });
    } catch (_) {
      // ignore
    }
  }

  function updateMediaSessionState(playbackState) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = playbackState;
    } catch (_) {
      // ignore
    }
  }

  function updateMediaPosition() {
    if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
    const duration = el.audio.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: el.audio.playbackRate || 1,
        position: clamp(el.audio.currentTime || 0, 0, duration),
      });
    } catch (_) {
      // ignore
    }
  }

  if ('mediaSession' in navigator) {
    const handlers = {
      play: () => { void playCurrent(); },
      pause: () => { el.audio.pause(); },
      previoustrack: () => { void playAdjacent(-1); },
      nexttrack: () => { void playAdjacent(1); },
      seekto: (details) => {
        if (details && details.seekTime != null && Number.isFinite(el.audio.duration)) {
          el.audio.currentTime = clamp(details.seekTime, 0, el.audio.duration);
        }
      },
      seekforward: () => {
        if (Number.isFinite(el.audio.duration)) el.audio.currentTime = Math.min(el.audio.duration, el.audio.currentTime + 10);
      },
      seekbackward: () => {
        el.audio.currentTime = Math.max(0, el.audio.currentTime - 10);
      },
    };
    for (const [action, handler] of Object.entries(handlers)) {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch (_) {
        // action not supported
      }
    }
  }

  // ---------- Prefetch next track ----------

  function clearPrefetch() {
    if (prefetchTimer) {
      clearTimeout(prefetchTimer);
      prefetchTimer = null;
    }
  }

  function schedulePrefetch() {
    clearPrefetch();
    if (state.shuffle || state.repeat === 'one') return;
    prefetchTimer = setTimeout(() => {
      prefetchTimer = null;
      const index = getCurrentIndex();
      if (index < 0) return;
      let next = null;
      if (index + 1 < state.tracks.length) next = state.tracks[index + 1];
      else if (state.repeat === 'all' && state.tracks.length) next = state.tracks[0];
      if (!next || next.cached) return;
      fetch(`/api/tracks/${encodeURIComponent(next.id)}/audio`, { headers: { Range: 'bytes=0-1' } })
        .then((res) => {
          if (!res.ok) return;
          next.cached = true;
          updateLibraryMeta();
          return res.arrayBuffer().catch(() => null);
        })
        .catch(() => { /* stiller Fehler */ });
    }, 4500);
  }

  // ---------- Password modal ----------

  function showPasswordModal() {
    if (!el.passwordModal.hidden) return;
    el.passwordModal.hidden = false;
    el.passwordError.hidden = true;
    el.passwordInput.value = '';
    setTimeout(() => {
      try { el.passwordInput.focus(); } catch (_) { /* ignore */ }
    }, 40);
  }

  el.passwordForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    el.passwordError.hidden = true;
    const password = el.passwordInput.value;
    if (!password) {
      el.passwordError.textContent = 'Bitte Passwort eingeben.';
      el.passwordError.hidden = false;
      return;
    }
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Falsches Passwort.');
      el.passwordModal.hidden = true;
      el.passwordInput.value = '';
      await boot();
    } catch (err) {
      el.passwordError.textContent = err.message || 'Falsches Passwort.';
      el.passwordError.hidden = false;
    }
  });

  // ---------- Service Worker ----------

  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => { /* PWA optional */ });
    });
  }

  // ---------- Init ----------

  updateModeButtons();
  updateRangeFill(el.seekBar);
  updatePlayButton();
  updateNowPlayingUI(null);
  updateLibraryMeta();
  void boot();
})();
